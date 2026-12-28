import { useState, useEffect, useRef, useCallback } from 'react'
import { MessageCircle, LogIn, RefreshCw } from 'lucide-react'
import { Button } from '@/shared/components/ui/Button'

// Модуль «Чат»: государственный ИИ-чат (LibreChat) внутри кабинета.
// Логика повторяет продовый ChatFrame v9:
//  1) iframe с чатом; чат сам шлёт postMessage «chat-need-login», если не залогинен;
//  2) первая попытка — тихий SSO через chat/oauth/openid (редирект без формы Keycloak
//     разрешён во фрейме; realm у чата и кабинета общий);
//  3) после второй неудачи — оверлей с попапом логина: окно name="chat-login"
//     после входа шлёт «chat-login-done» и закрывается (само или нашими силами).

const CHAT_URL = import.meta.env.VITE_CHAT_URL ?? 'https://chat.sakhalin.gov.ru/'
const SSO_URL = `${CHAT_URL.replace(/\/$/, '')}/oauth/openid`
const NEED_LOGIN_CONFIRM_COUNT = 2
const SSO_ATTEMPT_MS = 2500
const POPUP_POLL_MS = 500

type View = 'frame' | 'sso' | 'login'

function ChatSpinner() {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-5 bg-background/85 backdrop-blur-sm">
      <style>{`
        @keyframes cf-dash { 0% { stroke-dasharray: 20 122; stroke-dashoffset: 0; } 50% { stroke-dasharray: 90 52; stroke-dashoffset: -40; } 100% { stroke-dasharray: 20 122; stroke-dashoffset: -142; } }
        @keyframes cf-pulse-text { 0%, 100% { opacity: 0.5; transform: scale(1); } 50% { opacity: 1; transform: scale(1.15); } }
      `}</style>
      <svg width="52" height="52" viewBox="0 0 52 52" fill="none" className="animate-spin [animation-duration:1.1s]">
        <circle cx="26" cy="26" r="22" className="stroke-muted" strokeWidth="4" />
        <circle
          cx="26" cy="26" r="22"
          className="stroke-primary" strokeWidth="4" strokeLinecap="round"
          style={{ strokeDasharray: '20 122', animation: 'cf-dash 1.4s ease-in-out infinite', transform: 'rotate(-90 26 26)', transformOrigin: 'center' }}
        />
      </svg>
      <div className="text-sm tracking-wide text-muted-foreground" style={{ animation: 'cf-pulse-text 1.4s ease-in-out infinite' }}>
        Загружаем чат…
      </div>
    </div>
  )
}

export function Chat() {
  const [view, setView] = useState<View>('frame')
  const [loading, setLoading] = useState(true)
  const [frameKey, setFrameKey] = useState(0)
  const [popup, setPopup] = useState<Window | null>(null)
  const needLoginCount = useRef(0)

  const reloadFrame = useCallback(() => {
    needLoginCount.current = 0
    setView('frame')
    setLoading(true)
    setFrameKey((k) => k + 1)
  }, [])

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data === 'chat-need-login') {
        needLoginCount.current += 1
        if (needLoginCount.current >= NEED_LOGIN_CONFIRM_COUNT) {
          setView('login')
        } else {
          // тихая попытка SSO: если realm жив, чат залогинится без формы
          setView('sso')
          setLoading(true)
          setFrameKey((k) => k + 1)
        }
      }
      if (e.data === 'chat-login-done') {
        if (popup && !popup.closed) popup.close()
        reloadFrame()
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [popup, reloadFrame])

  // страховка тихого SSO: не задерживаемся на oauth-редиректе дольше SSO_ATTEMPT_MS
  useEffect(() => {
    if (view !== 'sso') return
    const t = setTimeout(reloadFrame, SSO_ATTEMPT_MS)
    return () => clearTimeout(t)
  }, [view, frameKey, reloadFrame])

  // если попап закрыли руками — пробуем перезагрузить чат
  useEffect(() => {
    if (!popup) return
    const t = setInterval(() => {
      if (popup.closed) reloadFrame()
    }, POPUP_POLL_MS)
    return () => clearInterval(t)
  }, [popup, reloadFrame])

  if (view === 'login') {
    return (
      <div className="fixed top-[57px] left-0 lg:left-[272px] right-0 bottom-0 z-10 flex flex-col items-center justify-center gap-4 bg-background">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
          <MessageCircle className="h-7 w-7 text-primary" />
        </div>
        <h2 className="text-lg font-semibold text-foreground">Чат требует входа</h2>
        <p className="max-w-md text-center text-sm text-muted-foreground">
          Войдите в открывшемся окне — оно закроется само, и чат появится здесь.
        </p>
        <Button onClick={() => setPopup(window.open(CHAT_URL, 'chat-login', 'width=680,height=760'))}>
          <LogIn className="mr-2 h-4 w-4" />
          Войти в чат
        </Button>
        <Button variant="outline" size="sm" onClick={reloadFrame}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Я вошёл — проверить
        </Button>
      </div>
    )
  }

  return (
    <div className="fixed top-[57px] left-0 lg:left-[272px] right-0 bottom-0 z-10 overflow-hidden bg-background">
      <iframe
        key={frameKey}
        src={view === 'sso' ? SSO_URL : CHAT_URL}
        title="Чат"
        className="h-full w-full border-0"
        allow="microphone; clipboard-read; clipboard-write"
        onLoad={() => setLoading(false)}
      />
      {loading && <ChatSpinner />}
    </div>
  )
}

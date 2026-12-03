const VARIABLE_PATTERN = /\{\{\s*(\w+)\s*\}\}/g

export function substituteTemplate(text: string, values: Record<string, string>) {
  return text.replace(VARIABLE_PATTERN, (match, key: string) => (Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match))
}

export function extractVariables(text: string) {
  return [...text.matchAll(VARIABLE_PATTERN)].map(match => match[1])
}

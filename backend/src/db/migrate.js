import pg from 'pg'
import dotenv from 'dotenv'
import { PRODUCTION_CALENDAR } from './productionCalendar.js'
import { VACATION_TIMESHEET_CODES } from '../lib/vacationTypes.js'
import { FULL_ACCESS_ROLES, PERMISSIONS, PERMISSION_CODES } from '../lib/permissionCatalog.js'

dotenv.config()

const { Pool } = pg

async function ensureDatabaseExists() {
  const pool = new Pool({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    database: 'postgres',
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  })

  const client = await pool.connect()
  try {
    const result = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = 'worker_cabinet'"
    )
    if (result.rows.length === 0) {
      console.log('Creating database worker_cabinet...')
      await client.query('CREATE DATABASE worker_cabinet')
      console.log('✅ Database worker_cabinet created')
    }
  } finally {
    client.release()
    await pool.end()
  }
}

async function runMigrations() {
  console.log('Starting migrations...')

  await ensureDatabaseExists()

  const pool = new Pool({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    database: 'worker_cabinet',
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  })

  const db = await pool.connect()
  
  try {
    // Step 1: Create ENUM types first
    console.log('Creating enum types...')
    
    try {
      await db.query(`CREATE TYPE vacation_type_enum AS ENUM (
        'annual_paid',
        'unpaid',
        'educational',
        'maternity',
        'child_care',
        'additional',
        'veteran'
      )`)
      console.log('  ✓ vacation_type_enum')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ vacation_type_enum (already exists)')
      } else {
        throw e
      }
    }

    try {
      await db.query(`CREATE TYPE request_status_enum AS ENUM (
        'on_approval',
        'approved',
        'rejected',
        'cancelled_by_employee',
        'cancelled_by_manager'
      )`)
      console.log('  ✓ request_status_enum')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ request_status_enum (already exists)')
      } else {
        throw e
      }
    }

    try {
      await db.query(`CREATE TYPE user_role_enum AS ENUM (
        'employee',
        'manager',
        'hr',
        'admin',
        'director'
      )`)
      console.log('  ✓ user_role_enum')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ user_role_enum (already exists)')
        try {
          await db.query(`ALTER TYPE user_role_enum ADD VALUE IF NOT EXISTS 'director'`)
          console.log('    ✓ director value added to enum')
        } catch (addErr) {
          if (!addErr.message.includes('already exists')) {
            console.log('    - director value:', addErr.message)
          }
        }
      } else {
        throw e
      }
    }

    try {
      await db.query(`ALTER TYPE user_role_enum ADD VALUE IF NOT EXISTS 'onboarding'`)
      console.log('  ✓ onboarding value added to user_role_enum')
    } catch (e) {
      if (!e.message.includes('already exists')) {
        console.log('  - onboarding enum:', e.message)
      }
    }

    try {
      await db.query(`ALTER TYPE user_role_enum ADD VALUE IF NOT EXISTS 'superadmin'`)
      console.log('  ✓ superadmin value added to user_role_enum')
    } catch (e) {
      if (!e.message.includes('already exists')) {
        console.log('  - superadmin enum:', e.message)
      }
    }

    try {
      await db.query(`CREATE TYPE user_status_enum AS ENUM (
        'active',
        'inactive',
        'on_leave'
      )`)
      console.log('  ✓ user_status_enum')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ user_status_enum (already exists)')
      } else {
        throw e
      }
    }

    console.log('✅ Enum types created')

    // Step 2: Create tables
    console.log('Creating tables...')
    
    await db.query(`
      CREATE TABLE IF NOT EXISTS departments (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        manager_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - departments:', e.message))

    await db.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL,
        middle_name VARCHAR(100),
        position VARCHAR(255) NOT NULL,
        department_id INTEGER REFERENCES departments(id),
        phone VARCHAR(20),
        birth_date DATE,
        hire_date DATE NOT NULL,
        status user_status_enum DEFAULT 'active',
        role user_role_enum DEFAULT 'employee',
        manager_id INTEGER REFERENCES users(id),
        avatar VARCHAR(500),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - users:', e.message))

    console.log('Creating organizations table...')
    await db.query(`
      CREATE TABLE IF NOT EXISTS organizations (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        slug VARCHAR(100) UNIQUE NOT NULL,
        inn VARCHAR(20),
        address TEXT,
        logo_s3_key VARCHAR(500),
        settings JSONB DEFAULT '{}',
        is_active BOOLEAN DEFAULT true,
        head_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `).catch(e => console.log('  - organizations:', e.message))
    console.log('  ✓ organizations')

    await db.query(`
      CREATE TABLE IF NOT EXISTS user_organization_pins (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        PRIMARY KEY (user_id, org_id)
      )
    `)

    await db.query(`ALTER TABLE organizations ADD COLUMN IF NOT EXISTS head_id INTEGER REFERENCES users(id) ON DELETE SET NULL`).catch(() => {})

    try {
      await db.query(`CREATE TYPE org_role_enum AS ENUM ('employee', 'manager', 'hr', 'admin')`)
      console.log('  ✓ org_role_enum')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ org_role_enum (already exists)')
      } else {
        throw e
      }
    }
    console.log('✅ Organizations table + org_role_enum created')

    await db.query(`
      CREATE TABLE IF NOT EXISTS user_organizations (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        org_role org_role_enum DEFAULT 'employee',
        department_id INTEGER REFERENCES departments(id),
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(user_id, org_id)
      )
    `).catch(e => console.log('  - user_organizations:', e.message))
    console.log('  ✓ user_organizations')

    await db.query(`
      CREATE TABLE IF NOT EXISTS role_mapping_rules (
        id SERIAL PRIMARY KEY,
        position_pattern VARCHAR(200) NOT NULL,
        org_role VARCHAR(50) NOT NULL,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `).catch(e => console.log('  - role_mapping_rules:', e.message))
    console.log('  ✓ role_mapping_rules')

    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_role_mapping_position ON role_mapping_rules(position_pattern)
    `).catch(e => console.log('  - idx_role_mapping_position:', e.message))
    console.log('  ✓ idx_role_mapping_position')

    await db.query(`
      CREATE TABLE IF NOT EXISTS vacation_balances (
        id SERIAL PRIMARY KEY,
        user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        total_days INTEGER DEFAULT 28 NOT NULL,
        used_days INTEGER DEFAULT 0 NOT NULL,
        available_days INTEGER DEFAULT 28 NOT NULL,
        reserved_days INTEGER DEFAULT 0 NOT NULL,
        organization_id INTEGER,
        last_accrual_date DATE,
        travel_available BOOLEAN DEFAULT false,
        travel_last_used_date DATE,
        travel_next_available_date DATE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - vacation_balances:', e.message))

    // Create request_statuses dictionary table
    await db.query(`
      CREATE TABLE IF NOT EXISTS request_statuses (
        id SERIAL PRIMARY KEY,
        code VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(100) NOT NULL
      )
    `).catch(e => console.log('  - request_statuses:', e.message))

    // Seed request_statuses
    const requestStatusesData = [
      { code: 'on_approval', name: 'На согласовании' },
      { code: 'approved', name: 'Согласовано' },
      { code: 'rejected', name: 'Отклонено' },
      { code: 'cancelled_by_employee', name: 'Отменено работником' },
      { code: 'cancelled_by_manager', name: 'Отменено руководителем' }
    ]
    for (const status of requestStatusesData) {
      await db.query(
        `INSERT INTO request_statuses (code, name) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`,
        [status.code, status.name]
      )
    }
    console.log('  ✓ request_statuses seeded')

    // Create vacation_types dictionary table
    await db.query(`
      CREATE TABLE IF NOT EXISTS vacation_types (
        id SERIAL PRIMARY KEY,
        code VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(100) NOT NULL
      )
    `).catch(e => console.log('  - vacation_types:', e.message))

    // Seed vacation_types
    const vacationTypesData = [
      { code: 'annual_paid', name: 'Ежегодный оплачиваемый' },
      { code: 'unpaid', name: 'Без сохранения зарплаты' },
      { code: 'educational', name: 'Учебный' },
      { code: 'maternity', name: 'Декретный' },
      { code: 'child_care', name: 'По уходу за ребёнком' },
      { code: 'additional', name: 'Дополнительный' },
      { code: 'veteran', name: 'Ветеранский' }
    ]
    for (const type of vacationTypesData) {
      await db.query(
        `INSERT INTO vacation_types (code, name) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [type.code, type.name]
      )
    }
    console.log('  ✓ vacation_types seeded')

    await db.query(`
      CREATE TABLE IF NOT EXISTS vacation_requests (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        start_date DATE NOT NULL,
        end_date DATE NOT NULL,
        duration INTEGER NOT NULL,
        vacation_type_id INTEGER REFERENCES vacation_types(id),
        status_id INTEGER REFERENCES request_statuses(id),
        comment TEXT,
        rejection_reason TEXT,
        cancellation_reason TEXT,
        has_travel BOOLEAN DEFAULT false,
        reference_document VARCHAR(500),
        reviewed_at TIMESTAMP,
        reviewed_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - vacation_requests:', e.message))

    await db.query(`
      CREATE TABLE IF NOT EXISTS vacation_request_status_history (
        id SERIAL PRIMARY KEY,
        request_id INTEGER NOT NULL REFERENCES vacation_requests(id) ON DELETE CASCADE,
        status_id INTEGER NOT NULL REFERENCES request_statuses(id),
        changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        changed_by INTEGER NOT NULL REFERENCES users(id),
        comment TEXT
      )
    `).catch(e => console.log('  - vacation_request_status_history:', e.message))

    await db.query(`
      CREATE TABLE IF NOT EXISTS vacation_restrictions (
        id SERIAL PRIMARY KEY,
        department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
        restriction_type VARCHAR(20) NOT NULL CHECK (restriction_type IN ('pair', 'group')),
        employee_ids INTEGER[] NOT NULL,
        max_concurrent INTEGER,
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_by INTEGER NOT NULL REFERENCES users(id)
      )
    `).catch(e => console.log('  - vacation_restrictions:', e.message))

    await db.query(`
      CREATE TABLE IF NOT EXISTS vacation_substitutions (
        id SERIAL PRIMARY KEY,
        vacation_request_id INTEGER NOT NULL REFERENCES vacation_requests(id) ON DELETE CASCADE,
        substitute_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        assigned_by INTEGER REFERENCES users(id),
        organization_id INTEGER,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(vacation_request_id, substitute_user_id)
      )
    `).catch(e => console.log('  - vacation_substitutions:', e.message))
    await db.query(`CREATE INDEX IF NOT EXISTS idx_vacation_substitutions_substitute ON vacation_substitutions(substitute_user_id)`).catch(() => {})
    await db.query(`ALTER TABLE vacation_substitutions ALTER COLUMN organization_id DROP NOT NULL`).catch(() => {})

    await db.query(`
      CREATE TABLE IF NOT EXISTS assistant_messages (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - assistant_messages:', e.message))

    await db.query(`
      CREATE TABLE IF NOT EXISTS assistant_sessions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT 'Новый чат',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - assistant_sessions:', e.message))

    await db.query(`
      ALTER TABLE assistant_messages ADD COLUMN IF NOT EXISTS session_id TEXT REFERENCES assistant_sessions(id) ON DELETE CASCADE
    `).catch(() => {})

    console.log('✅ Tables created')

    // Step 2.5: Add new columns to existing tables
    console.log('Adding new columns...')
    
    try {
      await db.query(`
        ALTER TABLE vacation_requests 
        ADD COLUMN IF NOT EXISTS reference_document VARCHAR(500)
      `)
      console.log('  ✓ reference_document column added to vacation_requests')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ reference_document (already exists)')
      } else {
        console.log('  - reference_document:', e.message)
      }
    }

    // Add status_id and vacation_type_id FK columns to vacation_requests
    try {
      await db.query(`ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS status_id INTEGER REFERENCES request_statuses(id)`)
      console.log('  ✓ status_id column added to vacation_requests')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ status_id (already exists)')
      } else {
        console.log('  - status_id:', e.message)
      }
    }

    try {
      await db.query(`ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS vacation_type_id INTEGER REFERENCES vacation_types(id)`)
      console.log('  ✓ vacation_type_id column added to vacation_requests')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ vacation_type_id (already exists)')
      } else {
        console.log('  - vacation_type_id:', e.message)
      }
    }

    // Add status_id FK column to vacation_request_status_history
    try {
      await db.query(`ALTER TABLE vacation_request_status_history ADD COLUMN IF NOT EXISTS status_id INTEGER REFERENCES request_statuses(id)`)
      console.log('  ✓ status_id column added to vacation_request_status_history')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ status_id (already exists in history)')
      } else {
        console.log('  - status_id in history:', e.message)
      }
    }

    // Migrate existing ENUM data to FK columns
    console.log('Migrating ENUM data to FK columns...')
    
    // Check if old ENUM columns exist
    const vrColumns = await db.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_name = 'vacation_requests' AND column_name IN ('status', 'vacation_type')
    `)
    const vrHasStatus = vrColumns.rows.some(r => r.column_name === 'status')
    const vrHasVacationType = vrColumns.rows.some(r => r.column_name === 'vacation_type')

    const histColumns = await db.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_name = 'vacation_request_status_history' AND column_name = 'status'
    `)
    const histHasStatus = histColumns.rows.length > 0

    // Migrate vacation_requests.status_id
    if (vrHasStatus) {
      try {
        const migrateStatus = await db.query(`
          UPDATE vacation_requests vr
          SET status_id = rs.id
          FROM request_statuses rs
          WHERE vr.status_id IS NULL 
            AND vr.status::text = rs.code
        `)
        if (migrateStatus.rowCount > 0) {
          console.log(`  ✓ Migrated ${migrateStatus.rowCount} vacation_requests.status_id`)
        }
      } catch (e) {
        console.log('  - migrate status:', e.message)
      }
    }

    // Migrate vacation_requests.vacation_type_id
    if (vrHasVacationType) {
      try {
        const migrateType = await db.query(`
          UPDATE vacation_requests vr
          SET vacation_type_id = vt.id
          FROM vacation_types vt
          WHERE vr.vacation_type_id IS NULL 
            AND vr.vacation_type::text = vt.code
        `)
        if (migrateType.rowCount > 0) {
          console.log(`  ✓ Migrated ${migrateType.rowCount} vacation_requests.vacation_type_id`)
        }
      } catch (e) {
        console.log('  - migrate vacation_type:', e.message)
      }
    }

    // Migrate vacation_request_status_history.status_id
    if (histHasStatus) {
      try {
        const migrateHistory = await db.query(`
          UPDATE vacation_request_status_history vrsh
          SET status_id = rs.id
          FROM request_statuses rs
          WHERE vrsh.status_id IS NULL 
            AND vrsh.status::text = rs.code
        `)
        if (migrateHistory.rowCount > 0) {
          console.log(`  ✓ Migrated ${migrateHistory.rowCount} vacation_request_status_history.status_id`)
        }
      } catch (e) {
        console.log('  - migrate history status:', e.message)
      }
    }

    console.log('✅ ENUM data migration completed')

    // Step 3: Create indexes
    console.log('Creating indexes...')
    await db.query('CREATE INDEX IF NOT EXISTS idx_vacation_requests_user_id ON vacation_requests(user_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_vacation_requests_status_id ON vacation_requests(status_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_vacation_requests_dates ON vacation_requests(start_date, end_date)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_users_department ON users(department_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_users_manager ON users(manager_id)').catch(e => {})
    console.log('✅ Indexes created')

    // Step 4: Create triggers
    console.log('Creating triggers...')
    
    await db.query(`
      CREATE OR REPLACE FUNCTION update_updated_at_column()
      RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at = CURRENT_TIMESTAMP;
        RETURN NEW;
      END;
      $$ language 'plpgsql'
    `)

    await db.query('DROP TRIGGER IF EXISTS update_users_updated_at ON users')
    await db.query(`CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()`)

    await db.query('DROP TRIGGER IF EXISTS update_vacation_balances_updated_at ON vacation_balances')
    await db.query(`CREATE TRIGGER update_vacation_balances_updated_at BEFORE UPDATE ON vacation_balances
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()`)

    await db.query('DROP TRIGGER IF EXISTS update_vacation_requests_updated_at ON vacation_requests')
    await db.query(`CREATE TRIGGER update_vacation_requests_updated_at BEFORE UPDATE ON vacation_requests
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()`)

    await db.query('DROP TRIGGER IF EXISTS update_departments_updated_at ON departments')
    await db.query(`CREATE TRIGGER update_departments_updated_at BEFORE UPDATE ON departments
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()`)

    await db.query(`
      CREATE OR REPLACE FUNCTION update_available_days()
      RETURNS TRIGGER AS $$
      BEGIN
        NEW.available_days := NEW.total_days - NEW.used_days - NEW.reserved_days;
        RETURN NEW;
      END;
      $$ language 'plpgsql'
    `)

    await db.query('DROP TRIGGER IF EXISTS update_balance_available_days ON vacation_balances')
    await db.query(`CREATE TRIGGER update_balance_available_days 
      BEFORE INSERT OR UPDATE ON vacation_balances
      FOR EACH ROW EXECUTE FUNCTION update_available_days()`)

    console.log('✅ Triggers created')

    // Step 4.5: Create company_projects tables (required for roadmap)
    console.log('Creating company_projects tables...')

    try {
      await db.query(`CREATE TYPE project_status_enum AS ENUM ('active', 'completed', 'paused')`)
      console.log('  ✓ project_status_enum created')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ project_status_enum (already exists)')
      } else {
        throw e
      }
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS company_projects (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        status project_status_enum DEFAULT 'active',
        start_date DATE,
        end_date DATE,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    console.log('  ✓ company_projects table created')

    await db.query(`
      CREATE TABLE IF NOT EXISTS company_project_members (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES company_projects(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role VARCHAR(50) NOT NULL DEFAULT 'member',
        joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        description TEXT,
        UNIQUE(project_id, user_id)
      )
    `)
    console.log('  ✓ company_project_members table created')

    await db.query('CREATE INDEX IF NOT EXISTS idx_cp_status ON company_projects(status)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_cpm_project ON company_project_members(project_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_cpm_user ON company_project_members(user_id)').catch(e => {})

    await db.query('DROP TRIGGER IF EXISTS update_company_projects_updated_at ON company_projects')
    await db.query(`
      CREATE TRIGGER update_company_projects_updated_at
      BEFORE UPDATE ON company_projects
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()
    `)

    try {
      await db.query(`ALTER TABLE company_projects ADD COLUMN IF NOT EXISTS full_name VARCHAR(500)`)
      console.log('  ✓ full_name column added to company_projects')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ full_name column (already exists)')
      }
    }

    console.log('✅ company_projects tables created')

    // Step 5: Create project roadmap table
    console.log('Creating project roadmap table...')
    
    await db.query(`
      CREATE TABLE IF NOT EXISTS project_roadmap (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES company_projects(id) ON DELETE CASCADE,
        title VARCHAR(500) NOT NULL,
        description TEXT,
        status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
        due_date DATE,
        order_index INTEGER DEFAULT 0,
        created_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - project_roadmap:', e.message))

    await db.query('CREATE INDEX IF NOT EXISTS idx_project_roadmap_project ON project_roadmap(project_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_project_roadmap_order ON project_roadmap(project_id, order_index)').catch(e => {})

    await db.query('DROP TRIGGER IF EXISTS update_project_roadmap_updated_at ON project_roadmap')
    await db.query(`CREATE TRIGGER update_project_roadmap_updated_at BEFORE UPDATE ON project_roadmap
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()`)

    console.log('✅ Project roadmap table created')

    // Step 6: Create roadmap v2 tables (rows + tasks) - for projectService
    console.log('Creating roadmap v2 tables...')

    await db.query(`
      CREATE TABLE IF NOT EXISTS project_roadmap_rows (
        id          SERIAL PRIMARY KEY,
        project_id  INTEGER NOT NULL REFERENCES company_projects(id) ON DELETE CASCADE,
        title       VARCHAR(255) NOT NULL,
        color       VARCHAR(20) DEFAULT '#6366f1',
        order_index INTEGER DEFAULT 0,
        created_by  INTEGER REFERENCES users(id),
        created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - project_roadmap_rows:', e.message))

    await db.query('CREATE INDEX IF NOT EXISTS idx_project_roadmap_rows_project ON project_roadmap_rows(project_id)').catch(e => {})

    await db.query(`
      CREATE TABLE IF NOT EXISTS project_roadmap_tasks (
        id          SERIAL PRIMARY KEY,
        project_id  INTEGER NOT NULL REFERENCES company_projects(id) ON DELETE CASCADE,
        row_id      INTEGER NOT NULL REFERENCES project_roadmap_rows(id) ON DELETE CASCADE,
        title       VARCHAR(500) NOT NULL,
        description TEXT,
        start_date  DATE,
        end_date    DATE,
        status      VARCHAR(20) DEFAULT 'pending'
                    CHECK (status IN ('pending', 'in_progress', 'completed')),
        priority    VARCHAR(20) DEFAULT 'medium',
        assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        order_index INTEGER DEFAULT 0,
        color       VARCHAR(20),
        created_by  INTEGER REFERENCES users(id),
        created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - project_roadmap_tasks:', e.message))

    await db.query('CREATE INDEX IF NOT EXISTS idx_project_roadmap_tasks_project ON project_roadmap_tasks(project_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_project_roadmap_tasks_row ON project_roadmap_tasks(row_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_project_roadmap_tasks_assignee ON project_roadmap_tasks(assignee_id)').catch(e => {})

    await db.query('DROP TRIGGER IF EXISTS trg_project_roadmap_tasks_updated_at ON project_roadmap_tasks')
    await db.query(`CREATE TRIGGER trg_project_roadmap_tasks_updated_at BEFORE UPDATE ON project_roadmap_tasks
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()`)

    // Also create roadmap_rows and roadmap_tasks for routes/projects.js compatibility
    await db.query(`
      CREATE TABLE IF NOT EXISTS roadmap_rows (
        id          SERIAL PRIMARY KEY,
        project_id  INTEGER NOT NULL REFERENCES company_projects(id) ON DELETE CASCADE,
        title       VARCHAR(255) NOT NULL,
        color       VARCHAR(20) DEFAULT '#6366f1',
        order_index INTEGER DEFAULT 0,
        created_by  INTEGER REFERENCES users(id),
        created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => {})

    await db.query(`
      CREATE TABLE IF NOT EXISTS roadmap_tasks (
        id          SERIAL PRIMARY KEY,
        project_id  INTEGER NOT NULL REFERENCES company_projects(id) ON DELETE CASCADE,
        row_id      INTEGER NOT NULL REFERENCES roadmap_rows(id) ON DELETE CASCADE,
        title       VARCHAR(500) NOT NULL,
        description TEXT,
        start_month VARCHAR(7),
        end_month   VARCHAR(7),
        status      VARCHAR(20) DEFAULT 'pending'
                    CHECK (status IN ('pending', 'in_progress', 'completed')),
        priority    VARCHAR(20) DEFAULT 'medium',
        is_milestone BOOLEAN DEFAULT false,
        color       VARCHAR(20),
        created_by  INTEGER REFERENCES users(id),
        created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => {})

    await db.query('CREATE INDEX IF NOT EXISTS idx_roadmap_rows_project ON roadmap_rows(project_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_roadmap_tasks_project ON roadmap_tasks(project_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_roadmap_tasks_row ON roadmap_tasks(row_id)').catch(e => {})

    await db.query('DROP TRIGGER IF EXISTS trg_roadmap_tasks_updated_at ON roadmap_tasks')
    await db.query(`CREATE TRIGGER trg_roadmap_tasks_updated_at BEFORE UPDATE ON roadmap_tasks
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()`)

    console.log('✅ Roadmap v2 tables created')

    try {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS responsibility_area TEXT`)
      console.log('  ✓ responsibility_area column added')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ responsibility_area (already exists)')
      } else {
        console.log('  - responsibility_area:', e.message)
      }
    }

    try {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS active_director BOOLEAN DEFAULT false`)
      console.log('  ✓ active_director column added')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ active_director (already exists)')
      } else {
        console.log('  - active_director:', e.message)
      }
    }

    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_active_director 
      ON users ((1)) WHERE active_director = true
    `).catch(e => {
      if (!e.message.includes('already exists')) {
        console.log('  - idx_users_active_director:', e.message)
      }
    })
    console.log('  ✓ idx_users_active_director unique index created')

    try {
      await db.query(`ALTER TABLE company_project_members ADD COLUMN IF NOT EXISTS description TEXT`)
      console.log('  ✓ description column added to company_project_members')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ description column (already exists)')
      } else {
        console.log('  - description:', e.message)
      }
    }

    // Add travel_destination to vacation_requests
    try {
      await db.query(`ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS travel_destination VARCHAR(255)`)
      console.log('  ✓ travel_destination column added')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ travel_destination (already exists)')
      } else {
        console.log('  - travel_destination:', e.message)
      }
    }

    // Create skills table
    console.log('Creating skills and user projects tables...')
    await db.query(`
      CREATE TABLE IF NOT EXISTS skills (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, name)
      )
    `).catch(e => console.log('  - skills:', e.message))

    // Create skills_dictionary table (global skills catalog)
    await db.query(`
      CREATE TABLE IF NOT EXISTS skills_dictionary (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) UNIQUE NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - skills_dictionary:', e.message))

    // Create user_skills junction table
    await db.query(`
      CREATE TABLE IF NOT EXISTS user_skills (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        skill_id INTEGER NOT NULL REFERENCES skills_dictionary(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, skill_id)
      )
    `).catch(e => console.log('  - user_skills:', e.message))

    await db.query(`
      CREATE TABLE IF NOT EXISTS projects (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        role VARCHAR(255) NOT NULL,
        status project_status_enum DEFAULT 'active',
        start_date DATE,
        end_date DATE,
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - projects:', e.message))

    await db.query('CREATE INDEX IF NOT EXISTS idx_skills_user_id ON skills(user_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_projects_user_id ON projects(user_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_user_skills_user ON user_skills(user_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_user_skills_skill ON user_skills(skill_id)').catch(e => {})

    await db.query('DROP TRIGGER IF EXISTS update_projects_updated_at ON projects')
    await db.query(`CREATE TRIGGER update_projects_updated_at BEFORE UPDATE ON projects
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()`)
    console.log('  ✓ skills and projects tables created')

    // Create user_documents table
    console.log('Creating user_documents table...')
    await db.query(`
      CREATE TABLE IF NOT EXISTS user_documents (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        file_path VARCHAR(500) NOT NULL,
        file_size BIGINT,
        mime_type VARCHAR(100),
        category VARCHAR(50) DEFAULT 'other',
        description TEXT,
        uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - user_documents:', e.message))
    await db.query('CREATE INDEX IF NOT EXISTS idx_ud_user ON user_documents(user_id)').catch(e => {})
    console.log('  ✓ user_documents table created')

    // Create project_documents and project_folders tables
    console.log('Creating project documents tables...')
    await db.query(`
      CREATE TABLE IF NOT EXISTS project_documents (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES company_projects(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        file_path VARCHAR(1024) NOT NULL,
        file_size BIGINT,
        mime_type VARCHAR(255),
        uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        folder_path VARCHAR(1024) NOT NULL DEFAULT '/',
        tags JSONB DEFAULT '[]',
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - project_documents:', e.message))

    try {
      await db.query(`ALTER TABLE project_documents ADD COLUMN IF NOT EXISTS folder_path VARCHAR(1024) NOT NULL DEFAULT '/'`)
      await db.query(`ALTER TABLE project_documents ADD COLUMN IF NOT EXISTS tags JSONB DEFAULT '[]'`)
      await db.query(`ALTER TABLE project_documents ADD COLUMN IF NOT EXISTS description TEXT`)
    } catch (e) {}

    await db.query(`
      CREATE TABLE IF NOT EXISTS project_folders (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES company_projects(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        path VARCHAR(1024) NOT NULL,
        parent_path VARCHAR(1024) NOT NULL DEFAULT '/',
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(project_id, path)
      )
    `).catch(e => console.log('  - project_folders:', e.message))

    await db.query('CREATE INDEX IF NOT EXISTS idx_pd_project ON project_documents(project_id)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_pdoc_project_folder ON project_documents(project_id, folder_path)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_pfold_project_parent ON project_folders(project_id, parent_path)').catch(e => {})
    console.log('  ✓ project documents tables created')

    // Add missing columns to project_roadmap_tasks (for existing tables)
    try {
      await db.query(`ALTER TABLE project_roadmap_tasks ADD COLUMN IF NOT EXISTS priority VARCHAR(20) DEFAULT 'medium'`)
      await db.query(`ALTER TABLE project_roadmap_tasks ADD COLUMN IF NOT EXISTS assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL`)
      await db.query(`ALTER TABLE project_roadmap_tasks ADD COLUMN IF NOT EXISTS order_index INTEGER DEFAULT 0`)
      console.log('  ✓ project_roadmap_tasks columns added')
    } catch (e) {}

    await db.query(`
      CREATE TABLE IF NOT EXISTS document_templates (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        category TEXT NOT NULL CHECK (category IN ('hr', 'legal', 'finance', 'general')),
        file_key TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INT NOT NULL,
        created_by INT REFERENCES users(id),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        download_count INT DEFAULT 0
      )
    `).catch(e => console.log('  - document_templates:', e.message))
    console.log('  ✓ document_templates')

    await db.query(`
      CREATE TABLE IF NOT EXISTS surveys (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        created_by INT REFERENCES users(id),
        target_type TEXT NOT NULL CHECK (target_type IN ('all', 'department', 'employees')),
        target_ids JSONB DEFAULT '[]',
        deadline DATE,
        anonymous BOOLEAN DEFAULT false,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'closed')),
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `).catch(e => console.log('  - surveys:', e.message))
    console.log('  ✓ surveys')

    await db.query(`
      CREATE TABLE IF NOT EXISTS survey_questions (
        id SERIAL PRIMARY KEY,
        survey_id INT REFERENCES surveys(id) ON DELETE CASCADE,
        order_index INT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('radio', 'checkbox', 'text', 'scale')),
        text TEXT NOT NULL,
        options JSONB DEFAULT '[]',
        scale_min INT DEFAULT 1,
        scale_max INT DEFAULT 5 CHECK (scale_max > scale_min),
        required BOOLEAN DEFAULT false
      )
    `).catch(e => console.log('  - survey_questions:', e.message))
    console.log('  ✓ survey_questions')

    await db.query(`
      CREATE TABLE IF NOT EXISTS survey_responses (
        id SERIAL PRIMARY KEY,
        survey_id INT REFERENCES surveys(id) ON DELETE CASCADE,
        user_id INT REFERENCES users(id),
        submitted_at TIMESTAMPTZ DEFAULT NOW()
      )
    `).catch(e => console.log('  - survey_responses:', e.message))
    console.log('  ✓ survey_responses')
    // Partial unique index — prevents duplicate non-anonymous responses
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS survey_responses_unique_non_anon
        ON survey_responses (survey_id, user_id) WHERE user_id IS NOT NULL
    `).catch(e => console.log('  - survey_responses index:', e.message))

    await db.query(`
      CREATE TABLE IF NOT EXISTS survey_answers (
        id SERIAL PRIMARY KEY,
        response_id INT REFERENCES survey_responses(id) ON DELETE CASCADE,
        question_id INT REFERENCES survey_questions(id) ON DELETE CASCADE,
        value TEXT,
        values JSONB
      )
    `).catch(e => console.log('  - survey_answers:', e.message))
    console.log('  ✓ survey_answers')

    await db.query(`
      CREATE TABLE IF NOT EXISTS onboarding_templates (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        content_text TEXT,
        file_key VARCHAR(500),
        CONSTRAINT content_or_file CHECK (content_text IS NOT NULL OR file_key IS NOT NULL),
        department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
        position VARCHAR(255),
        created_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT NOW()
      )
    `).catch(e => console.log('  - onboarding_templates:', e.message))
    console.log('  ✓ onboarding_templates')

    await db.query(`
      CREATE TABLE IF NOT EXISTS employee_onboarding (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        started_by INTEGER REFERENCES users(id),
        started_at TIMESTAMP DEFAULT NOW(),
        completed_at TIMESTAMP
      )
    `).catch(e => console.log('  - employee_onboarding:', e.message))
    console.log('  ✓ employee_onboarding')

    await db.query(`
      CREATE TABLE IF NOT EXISTS employee_onboarding_documents (
        id SERIAL PRIMARY KEY,
        onboarding_id INTEGER REFERENCES employee_onboarding(id) ON DELETE CASCADE,
        template_id INTEGER REFERENCES onboarding_templates(id) ON DELETE RESTRICT,
        acknowledged_at TIMESTAMP,
        UNIQUE (onboarding_id, template_id)
      )
    `).catch(e => console.log('  - employee_onboarding_documents:', e.message))
    console.log('  ✓ employee_onboarding_documents')

    await db.query(`
      CREATE TABLE IF NOT EXISTS document_access_tokens (
        id SERIAL PRIMARY KEY,
        token VARCHAR(255) UNIQUE NOT NULL,
        document_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - document_access_tokens:', e.message))
    await db.query('CREATE INDEX IF NOT EXISTS idx_dat_token ON document_access_tokens(token)').catch(e => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_dat_expires ON document_access_tokens(expires_at)').catch(e => {})
    console.log('  ✓ document_access_tokens')

    await db.query(`
      CREATE TABLE IF NOT EXISTS hr_hierarchy (
        id INTEGER PRIMARY KEY DEFAULT 1,
        data JSONB NOT NULL DEFAULT '{"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}',
        updated_at TIMESTAMP DEFAULT NOW(),
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT single_row CHECK (id = 1)
      )
    `).catch(e => console.log('  - hr_hierarchy:', e.message))
    await db.query('ALTER TABLE hr_hierarchy DROP CONSTRAINT IF EXISTS single_row').catch(e => console.log('  - hr_hierarchy single_row:', e.message))
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_hierarchy_org ON hr_hierarchy (organization_id)').catch(e => console.log('  - uq_hr_hierarchy_org:', e.message))
    console.log('  ✓ hr_hierarchy')

    await db.query(`
      CREATE TABLE IF NOT EXISTS global_hierarchy (
        id INTEGER PRIMARY KEY DEFAULT 1,
        data JSONB NOT NULL DEFAULT '{"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}',
        updated_at TIMESTAMP DEFAULT NOW(),
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT single_row_global CHECK (id = 1)
      )
    `).catch(e => console.log('  - global_hierarchy:', e.message))
    console.log('  ✓ global_hierarchy')

    await db.query(`
      CREATE TABLE IF NOT EXISTS department_hierarchy (
        department_id INTEGER PRIMARY KEY REFERENCES departments(id) ON DELETE CASCADE,
        data JSONB NOT NULL DEFAULT '{"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}',
        updated_at TIMESTAMP DEFAULT NOW(),
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
      )
    `).catch(e => console.log('  - department_hierarchy:', e.message))
    console.log('  ✓ department_hierarchy')

    await db.query(`ALTER TABLE document_templates ADD COLUMN IF NOT EXISTS purpose TEXT`)
      .catch(e => console.log('  - document_templates.purpose:', e.message))
    console.log('  ✓ document_templates.purpose')

    await db.query('DROP INDEX IF EXISTS idx_dt_purpose')
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_dt_org_purpose
      ON document_templates (organization_id, purpose)
      WHERE purpose IS NOT NULL
    `).catch(e => console.log('  - idx_dt_org_purpose:', e.message))
    console.log('  ✓ idx_dt_org_purpose')

    try {
      await db.query(`ALTER TABLE departments ADD COLUMN IF NOT EXISTS description TEXT`)
      console.log('  ✓ description column added to departments')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ description (already exists)')
      } else {
        console.log('  - description:', e.message)
      }
    }

    try {
      await db.query(`ALTER TABLE departments ADD COLUMN IF NOT EXISTS vacation_requests_blocked BOOLEAN DEFAULT false`)
      console.log('  ✓ vacation_requests_blocked column added to departments')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ vacation_requests_blocked (already exists)')
      } else {
        console.log('  - vacation_requests_blocked:', e.message)
      }
    }

    
    try {
      const fkExists = await db.query(`SELECT 1 FROM pg_constraint WHERE conname = 'departments_manager_id_fkey'`)
      if (fkExists.rows.length === 0) {
        await db.query(`ALTER TABLE departments ADD CONSTRAINT departments_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES users(id) ON DELETE SET NULL`)
        console.log('  ✓ departments.manager_id FK to users added')
      } else {
        console.log('  ✓ departments.manager_id FK (already exists)')
      }
    } catch (e) {
      console.log('  - departments.manager_id FK:', e.message)
    }

    try {
      await db.query(`ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS transfer_requested_at TIMESTAMP`)
      console.log('  ✓ transfer_requested_at column added to vacation_requests')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ transfer_requested_at (already exists)')
      } else {
        console.log('  - transfer_requested_at:', e.message)
      }
    }

    try {
      await db.query(`ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS transfer_reason TEXT`)
      console.log('  ✓ transfer_reason column added to vacation_requests')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ transfer_reason (already exists)')
      } else {
        console.log('  - transfer_reason:', e.message)
      }
    }

    try {
      await db.query(`ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS transferred_from_id INTEGER REFERENCES vacation_requests(id)`)
      console.log('  ✓ transferred_from_id column added to vacation_requests')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ transferred_from_id (already exists)')
      } else {
        console.log('  - transferred_from_id:', e.message)
      }
    }

    try {
      await db.query(`ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS transfer_note TEXT`)
      console.log('  ✓ transfer_note column added to vacation_requests')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ transfer_note (already exists)')
      } else {
        console.log('  - transfer_note:', e.message)
      }
    }

    try {
      await db.query(`ALTER TABLE vacation_balances ADD COLUMN IF NOT EXISTS year INTEGER`)
      console.log('  ✓ year column added to vacation_balances')
    } catch (e) {
      if (e.message.includes('already exists')) {
        console.log('  ✓ year column (already exists)')
      } else {
        console.log('  - year column:', e.message)
      }
    }

    await db.query(`UPDATE vacation_balances SET year = EXTRACT(YEAR FROM CURRENT_DATE) WHERE year IS NULL`)
    console.log('  ✓ vacation_balances year populated')

    try {
      await db.query(`ALTER TABLE vacation_balances ALTER COLUMN year SET DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)`)
      await db.query(`ALTER TABLE vacation_balances ALTER COLUMN year SET NOT NULL`)
      console.log('  ✓ vacation_balances year NOT NULL + DEFAULT')
    } catch (e) {
      console.log('  - year constraints:', e.message)
    }

    await db.query(`ALTER TABLE vacation_balances DROP CONSTRAINT IF EXISTS vacation_balances_user_id_key`)
    await db.query(`ALTER TABLE vacation_balances DROP CONSTRAINT IF EXISTS vacation_balances_user_id_year_key`)
    await db.query(`ALTER TABLE vacation_balances DROP CONSTRAINT IF EXISTS vacation_balances_user_org_year_key`)
    await db.query(`ALTER TABLE vacation_balances ADD CONSTRAINT vacation_balances_user_org_year_key UNIQUE (user_id, organization_id, year)`)
    console.log('  ✓ vacation_balances UNIQUE(user_id, organization_id, year)')

    await db.query(`
  CREATE TABLE IF NOT EXISTS timesheets (
    id            SERIAL PRIMARY KEY,
    department_id INTEGER NOT NULL REFERENCES departments(id),
    year          INTEGER NOT NULL,
    month         INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    status        VARCHAR(20) NOT NULL DEFAULT 'draft',
    created_by    INTEGER REFERENCES users(id),
    updated_by    INTEGER REFERENCES users(id),
    updated_at    TIMESTAMP,
    created_at    TIMESTAMP DEFAULT NOW(),
    UNIQUE(department_id, year, month)
  )
`)

    await db.query(`
  CREATE TABLE IF NOT EXISTS timesheet_entries (
    id           SERIAL PRIMARY KEY,
    timesheet_id INTEGER NOT NULL REFERENCES timesheets(id) ON DELETE CASCADE,
    employee_id  INTEGER NOT NULL REFERENCES users(id),
    date         DATE NOT NULL,
    code         VARCHAR(10),
    UNIQUE(timesheet_id, employee_id, date)
  )
`)

    await db.query(`
  ALTER TABLE timesheet_entries ADD COLUMN IF NOT EXISTS minutes INTEGER CHECK (minutes BETWEEN 0 AND 1440)
 `)

    await db.query(`
  ALTER TABLE timesheet_entries ADD COLUMN IF NOT EXISTS is_submitted BOOLEAN NOT NULL DEFAULT false;
  ALTER TABLE timesheet_entries ADD COLUMN IF NOT EXISTS is_automatic BOOLEAN NOT NULL DEFAULT false
 `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS outlook_tokens (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `).catch(e => console.log('  - outlook_tokens:', e.message))
    console.log('  ✓ outlook_tokens')

    await db.query(`
      CREATE TABLE IF NOT EXISTS exchange_credentials (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        ews_url TEXT NOT NULL,
        username TEXT NOT NULL,
        password_encrypted TEXT NOT NULL,
        domain TEXT DEFAULT '',
        connected_at TIMESTAMP DEFAULT NOW()
      )
    `).catch(e => console.log('  - exchange_credentials:', e.message))
    console.log('  ✓ exchange_credentials')

    // Step: Admin panel — dynamic roles, permissions, audit_log, system_settings
    console.log('Creating admin panel tables...')

    try {
      await db.query(`ALTER TABLE users ALTER COLUMN role TYPE VARCHAR(50)`)
      console.log('  ✓ users.role converted from ENUM to VARCHAR(50)')
    } catch (e) {
      if (e.message.includes('cannot alter type of a column used by a view')) {
        console.log('  - users.role ENUM→VARCHAR: blocked by view dependency')
      } else if (!e.message.includes('already') && !e.message.includes('cannot alter')) {
        console.log('  - users.role ENUM→VARCHAR:', e.message)
      }
    }
    try {
      await db.query(`ALTER TABLE users ALTER COLUMN role SET DEFAULT 'employee'`)
    } catch (e) {}

    await db.query(`
      CREATE TABLE IF NOT EXISTS roles (
        id SERIAL PRIMARY KEY,
        name VARCHAR(50) UNIQUE NOT NULL,
        description TEXT,
        is_system BOOLEAN NOT NULL DEFAULT false,
        color VARCHAR(20),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    console.log('  ✓ roles')

    const systemRoles = [
      { name: 'employee', description: 'Работник', color: '#6366f1' },
      { name: 'manager', description: 'Руководитель', color: '#f59e0b' },
      { name: 'hr', description: 'HR-менеджер', color: '#10b981' },
      { name: 'admin', description: 'Администратор', color: '#ef4444' },
      { name: 'director', description: 'Директор', color: '#8b5cf6' },
      { name: 'onboarding', description: 'Онбординг', color: '#06b6d4' },
      { name: 'superadmin', description: 'Глобальный супер-администратор', color: '#dc2626' },
    ]
    for (const r of systemRoles) {
      await db.query(
        `INSERT INTO roles (name, description, is_system, color) VALUES ($1, $2, true, $3) ON CONFLICT (name) DO NOTHING`,
        [r.name, r.description, r.color]
      )
    }
    console.log('  ✓ system roles seeded')

    await db.query(`
      CREATE TABLE IF NOT EXISTS permissions (
        id SERIAL PRIMARY KEY,
        code VARCHAR(100) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        module VARCHAR(50) NOT NULL,
        description TEXT
      )
    `)
    console.log('  ✓ permissions')


    await db.query(`
      CREATE TABLE IF NOT EXISTS role_permissions (
        role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
        PRIMARY KEY (role_id, permission_id)
      )
    `)
    console.log('  ✓ role_permissions')


    await db.query(`
      CREATE TABLE IF NOT EXISTS audit_log (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        user_name VARCHAR(255),
        action VARCHAR(100) NOT NULL,
        entity_type VARCHAR(50),
        entity_id VARCHAR(50),
        details JSONB,
        ip_address VARCHAR(45),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id)').catch(() => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action)').catch(() => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at)').catch(() => {})
    console.log('  ✓ audit_log')

    await db.query(`
      CREATE TABLE IF NOT EXISTS system_settings (
        key VARCHAR(100) PRIMARY KEY,
        value TEXT NOT NULL,
        description TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    console.log('  ✓ system_settings')

    const settings = [
      { key: 'timesheet_auto_create', value: 'false', desc: 'Фоновое создание табелей первого числа месяца' },
      { key: 'vacation_default_days', value: '28', desc: 'Количество дней отпуска по умолчанию' },
      { key: 'session_duration_days', value: '7', desc: 'Длительность сессии (дни)' },
      { key: 'password_min_length', value: '8', desc: 'Минимальная длина пароля' },
      { key: 'login_title', value: 'Личный кабинет работника', desc: 'Заголовок на странице входа' },
      { key: 'login_subtitle', value: 'Единая платформа для управления персоналом, отпусками и документами', desc: 'Описание на странице входа' },
      { key: 'login_demo_buttons', value: 'true', desc: 'Показывать демо-кнопки быстрого входа' },
      { key: 'assistant_api_url', value: '', desc: 'API URL ассистента (OpenAI-совместимый)' },
      { key: 'assistant_api_key', value: '', desc: 'API ключ ассистента' },
      { key: 'assistant_model', value: 'gpt-4o-mini', desc: 'Модель AI ассистента' },
      { key: 'assistant_system_prompt', value: 'Ты — кадровый ассистент. Помогай работникам с вопросами о кадрах, отпусках, документах. Отвечай на русском языке.', desc: 'Системный промпт ассистента' },
      { key: 'assistant_agent_enabled', value: 'false', desc: 'Включить встроенный Mini-Agent (Docker)' },
      { key: 'assistant_agent_model', value: 'qwen2.5:3b', desc: 'Модель Ollama для Mini-Agent' },
      { key: 'assistant_agent_base_url', value: 'http://host.docker.internal:11434/v1', desc: 'Ollama Base URL для Mini-Agent' },
      { key: 'assistant_agent_port', value: '8642', desc: 'Порт Mini-Agent' },
      { key: 'assistant_temperature', value: '0.7', desc: 'Температура (креативность ответов, 0.0-2.0)' },
      { key: 'assistant_max_tokens', value: '2048', desc: 'Максимум токенов в ответе' },
      { key: 'assistant_history_limit', value: '20', desc: 'Количество сообщений истории, отправляемых в контекст' },
    ]
    for (const s of settings) {
      await db.query(
        `INSERT INTO system_settings (key, value, description) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING`,
        [s.key, s.value, s.desc]
      )
    }
    console.log('  ✓ system_settings seeded')

    console.log('✅ Admin panel tables created')

    // Step: Error log + failed logins + account lockout
    console.log('Creating security tables...')

    await db.query(`
      CREATE TABLE IF NOT EXISTS error_log (
        id SERIAL PRIMARY KEY,
        message TEXT NOT NULL,
        stack TEXT,
        path VARCHAR(500),
        method VARCHAR(10),
        status_code INTEGER,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        user_email VARCHAR(255),
        ip VARCHAR(45),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_error_log_created ON error_log(created_at)').catch(() => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_error_log_status ON error_log(status_code)').catch(() => {})
    await db.query(`ALTER TABLE error_log ADD COLUMN IF NOT EXISTS module VARCHAR(50)`).catch(() => {})
    await db.query('ALTER TABLE error_log ADD COLUMN IF NOT EXISTS actions JSONB').catch(() => {})
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ').catch(() => {})
    console.log('  ✓ error_log')

    await db.query(`
      CREATE TABLE IF NOT EXISTS failed_login_attempts (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        ip_address VARCHAR(45),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_failed_login_created ON failed_login_attempts(created_at)').catch(() => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_failed_login_email ON failed_login_attempts(email)').catch(() => {})
    console.log('  ✓ failed_login_attempts')

    try {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP`)
      console.log('  ✓ locked_until column')
    } catch (e) {}
    try {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INTEGER DEFAULT 0`)
      console.log('  ✓ failed_login_count column')
    } catch (e) {}
    try {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS office VARCHAR(100)`)
      console.log('  ✓ office column')
    } catch (e) {}
    try {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS cabinet VARCHAR(50)`)
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS gender VARCHAR(20)`)
      console.log('  ✓ cabinet column')
    } catch (e) {}

    console.log('✅ Security tables created')

    // Step: Inventory
    console.log('Creating inventory tables...')

    const hasOldCategories = await db.query("SELECT 1 FROM information_schema.tables WHERE table_name = 'inventory_categories'")
    if (hasOldCategories.rows.length > 0) {
      await db.query('ALTER TABLE inventory_categories RENAME TO inventory_sections').catch(() => {})
      console.log('  ✓ inventory_categories → inventory_sections')
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS inventory_sections (
        id SERIAL PRIMARY KEY,
        code VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(100) NOT NULL,
        description TEXT,
        icon VARCHAR(50),
        sort_order INTEGER DEFAULT 0,
        field_schema JSONB NOT NULL DEFAULT '[]',
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - inventory_sections:', e.message))

    await db.query(`ALTER TABLE inventory_sections ADD COLUMN IF NOT EXISTS description TEXT`).catch(() => {})
    await db.query(`ALTER TABLE inventory_sections ADD COLUMN IF NOT EXISTS icon VARCHAR(50)`).catch(() => {})
    await db.query(`ALTER TABLE inventory_sections ADD COLUMN IF NOT EXISTS field_schema JSONB NOT NULL DEFAULT '[]'`).catch(() => {})
    await db.query(`ALTER TABLE inventory_sections ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`).catch(() => {})

    const hasCategoryColumn = await db.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'inventory_items' AND column_name = 'category_id'")
    if (hasCategoryColumn.rows.length > 0) {
      await db.query('ALTER TABLE inventory_items RENAME COLUMN category_id TO section_id').catch(() => {})
      console.log('  ✓ inventory_items.category_id → section_id')
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS inventory_items (
        id SERIAL PRIMARY KEY,
        name VARCHAR(200) NOT NULL,
        inventory_number VARCHAR(100) UNIQUE NOT NULL,
        section_id INTEGER REFERENCES inventory_sections(id) ON DELETE SET NULL,
        serial_number VARCHAR(200),
        status VARCHAR(30) NOT NULL DEFAULT 'in_stock',
        condition VARCHAR(30) NOT NULL DEFAULT 'good',
        location VARCHAR(200),
        purchase_date DATE,
        cost NUMERIC(12,2),
        notes TEXT,
        field_values JSONB NOT NULL DEFAULT '{}',
        assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        organization_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - inventory_items:', e.message))

    await db.query(`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS field_values JSONB NOT NULL DEFAULT '{}'`).catch(() => {})

    await db.query(`CREATE INDEX IF NOT EXISTS idx_inventory_items_status ON inventory_items (status)`).catch(() => {})
    await db.query(`CREATE INDEX IF NOT EXISTS idx_inventory_items_section ON inventory_items (section_id)`).catch(() => {})
    await db.query(`CREATE INDEX IF NOT EXISTS idx_inventory_items_assigned ON inventory_items (assigned_to)`).catch(() => {})

    await db.query(`
      CREATE TABLE IF NOT EXISTS inventory_movements (
        id SERIAL PRIMARY KEY,
        item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        action VARCHAR(30) NOT NULL,
        from_status VARCHAR(30),
        to_status VARCHAR(30),
        comment TEXT,
        performed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(e => console.log('  - inventory_movements:', e.message))

    await db.query(`CREATE INDEX IF NOT EXISTS idx_inventory_movements_item ON inventory_movements (item_id)`).catch(() => {})

    const inventorySectionsData = [
      {
        code: 'arm', name: 'АРМ', description: 'Автоматизированные рабочие места: компьютеры, мониторы, периферия', icon: 'Monitor', sort: 10,
        fields: [
          { key: 'type', label: 'Тип', type: 'select', required: true, options: ['Системный блок', 'Ноутбук', 'Моноблок', 'Тонкий клиент', 'Монитор'], unit: null },
          { key: 'os', label: 'Операционная система', type: 'text', required: false, options: null, unit: null },
          { key: 'ip', label: 'IP-адрес', type: 'text', required: false, options: null, unit: null },
          { key: 'cpu', label: 'Процессор', type: 'text', required: false, options: null, unit: null },
          { key: 'ram', label: 'ОЗУ', type: 'text', required: false, options: null, unit: null },
          { key: 'warranty_until', label: 'Гарантия до', type: 'date', required: false, options: null, unit: null }
        ]
      },
      {
        code: 'furniture', name: 'Мебель', description: 'Столы, стулья, шкафы, стойки', icon: 'Armchair', sort: 20,
        fields: [
          { key: 'material', label: 'Материал', type: 'select', required: false, options: ['ДСП', 'МДФ', 'Металл', 'Стекло', 'Ткань', 'Кожа'], unit: null },
          { key: 'color', label: 'Цвет', type: 'text', required: false, options: null, unit: null },
          { key: 'dimensions', label: 'Габариты', type: 'text', required: false, options: null, unit: null }
        ]
      },
      {
        code: 'office_equipment', name: 'Оргтехника', description: 'Принтеры, сканеры, МФУ, проекторы', icon: 'Printer', sort: 30,
        fields: [
          { key: 'type', label: 'Тип', type: 'select', required: true, options: ['Принтер', 'Сканер', 'МФУ', 'Проектор', 'ИБП'], unit: null },
          { key: 'consumable', label: 'Расходник', type: 'text', required: false, options: null, unit: null }
        ]
      },
      {
        code: 'appliances', name: 'Бытовая техника', description: 'Чайники, холодильники, кондиционеры', icon: 'Refrigerator', sort: 40,
        fields: [
          { key: 'power', label: 'Мощность', type: 'text', required: false, options: null, unit: 'Вт' },
          { key: 'warranty_until', label: 'Гарантия до', type: 'date', required: false, options: null, unit: null }
        ]
      },
      {
        code: 'equipment', name: 'Оборудование', description: 'Серверы, сетевое и специализированное оборудование', icon: 'Server', sort: 50,
        fields: [
          { key: 'type', label: 'Тип', type: 'select', required: false, options: ['Сервер', 'Сетевое оборудование', 'Специализированное'], unit: null },
          { key: 'ip', label: 'IP-адрес', type: 'text', required: false, options: null, unit: null }
        ]
      },
      { code: 'other', name: 'Прочее', description: 'Иное имущество', icon: 'Package', sort: 60, fields: [] }
    ]
    for (const s of inventorySectionsData) {
      await db.query(
        `INSERT INTO inventory_sections (code, name, description, icon, sort_order, field_schema)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, icon = EXCLUDED.icon, sort_order = EXCLUDED.sort_order, field_schema = EXCLUDED.field_schema`,
        [s.code, s.name, s.description, s.icon, s.sort, JSON.stringify(s.fields)]
      )
    }
    console.log('  ✓ inventory sections seeded')
    console.log('  ✓ inventory tables created')

    // Step: Modules toggle
    console.log('Creating modules table...')
    await db.query(`
      CREATE TABLE IF NOT EXISTS modules (
        id SERIAL PRIMARY KEY,
        code VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        icon VARCHAR(50),
        route VARCHAR(255),
        category VARCHAR(100) DEFAULT 'general',
        sort_order INTEGER DEFAULT 0,
        is_enabled BOOLEAN NOT NULL DEFAULT true,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `)
    console.log('  ✓ modules')

    try {
      await db.query(`ALTER TABLE modules ADD COLUMN IF NOT EXISTS category VARCHAR(100) DEFAULT 'general'`)
      console.log('  ✓ modules category column')
    } catch (e) {}

    try {
      await db.query(`ALTER TABLE modules ADD COLUMN IF NOT EXISTS settings JSONB DEFAULT '{}'`)
      console.log('  ✓ modules settings column')
    } catch (e) {}

    const categoryMap = {
      vacation: 'hr', surveys: 'work', projects: 'work', documents: 'docs',
      timesheet: 'work', onboarding: 'hr', hierarchy: 'hr',
      dictionaries: 'admin', skills: 'hr', calendar: 'admin',
      notifications: 'docs', assistant: 'general',
    }
    for (const [code, category] of Object.entries(categoryMap)) {
      await db.query(`UPDATE modules SET category = $1 WHERE code = $2 AND (category IS NULL OR category = 'general')`, [category, code])
    }

    const defaultModules = [
      { code: 'vacation', name: 'Отпуска', description: 'Управление отпусками, балансы, заявления', icon: 'Plane', route: '/vacation', sort: 10, category: 'hr' },
      { code: 'surveys', name: 'Опросы', description: 'Создание и прохождение опросов', icon: 'ClipboardList', route: '/surveys', sort: 20, category: 'work' },
      { code: 'projects', name: 'Проекты', description: 'Управление проектами и задачами', icon: 'FolderKanban', route: '/projects', sort: 30, category: 'work' },
      { code: 'documents', name: 'Документы', description: 'Загрузка и хранение документов', icon: 'FolderOpen', route: '/documents', sort: 40, category: 'docs' },
      { code: 'timesheet', name: 'Табель', description: 'Учёт рабочего времени по Т-13', icon: 'Calendar', route: '/timesheet', sort: 50, category: 'work' },
      { code: 'onboarding', name: 'Онбординг', description: 'Адаптация новых работников', icon: 'UserPlus', route: '/onboarding', sort: 60, category: 'hr' },
      { code: 'hierarchy', name: 'Иерархия', description: 'Организационная структура компании', icon: 'Network', route: '/hr/hierarchy', sort: 70, category: 'hr' },
      { code: 'dictionaries', name: 'Справочники', description: 'Справочники должностей, тегов, типов', icon: 'BookOpen', route: '/hr/dictionaries', sort: 80, category: 'admin' },
      { code: 'skills', name: 'Теги', description: 'Управление тегами на профилях работников', icon: 'Tag', route: null, sort: 85, category: 'hr' },
      { code: 'calendar', name: 'Календарь', description: 'Интеграция с Outlook/EWS календарём', icon: 'CalendarDays', route: '/calendar', sort: 90, category: 'admin' },
      { code: 'notifications', name: 'Уведомления', description: 'Email-уведомления о событиях в системе', icon: 'Bell', route: '/notifications', sort: 100, category: 'docs' },
      { code: 'auth', name: 'Авторизация', description: 'Настройки аутентификации, авторизации и безопасности', icon: 'Lock', route: null, sort: 5, category: 'core' },
      { code: 'assistant', name: 'AI Ассистент', description: 'Кадровый AI-ассистент для ответов на вопросы работников', icon: 'Bot', route: '/assistant', sort: 15, category: 'general' },
      { code: 'appearance', name: 'Внешний вид', description: 'Тема оформления системы', icon: 'Palette', route: null, sort: 3, category: 'core' },
      { code: 'mailing', name: 'Рассылки', description: 'Рассылка информации работникам', icon: 'Send', route: '/hr/mailing', sort: 25, category: 'hr' },
      { code: 'day_offs', name: 'Отгулы', description: 'Начисление и оформление отгулов', icon: 'Coffee', route: null, sort: 12, category: 'hr' },
      { code: 'inventory', name: 'Инвентаризация', description: 'Учёт оборудования, мебели и материальных ценностей', icon: 'Boxes', route: '/inventory', sort: 45, category: 'work' },
      { code: 'knowledge', name: 'База знаний', description: 'Статьи, регламенты и инструкции с поиском по категориям', icon: 'BookMarked', route: '/knowledge', sort: 105, category: 'docs' },
    ]
    for (const m of defaultModules) {
      await db.query(
        `INSERT INTO modules (code, name, description, icon, route, sort_order, category) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (code) DO NOTHING`,
        [m.code, m.name, m.description, m.icon, m.route, m.sort, m.category]
      )
    }
    console.log('  ✓ modules seeded')
    await db.query("UPDATE modules SET category = 'hr' WHERE code = 'mailing'").catch(() => {})
    await db.query("UPDATE modules SET name = 'Теги', description = 'Управление тегами на профилях работников', icon = 'Tag' WHERE code = 'skills'").catch(() => {})
    await db.query("UPDATE modules SET description = 'Справочники должностей, тегов, типов' WHERE code = 'dictionaries'").catch(() => {})
    await db.query("DELETE FROM modules WHERE code = 'analytics'").catch(() => {})
    await db.query("DELETE FROM permissions WHERE module = 'analytics'").catch(() => {})
    await db.query("DELETE FROM modules WHERE code = 'substitution'").catch(() => {})
    await db.query("DELETE FROM permissions WHERE module = 'substitution'").catch(() => {})
    await db.query("DELETE FROM module_overrides WHERE module_code = 'substitution'").catch(() => {})
    const appearanceResult = await db.query("SELECT settings FROM modules WHERE code = 'appearance'")
    if (appearanceResult.rows.length > 0 && !appearanceResult.rows[0].settings) {
      await db.query("UPDATE modules SET settings = '{\"activeTheme\":\"crct\"}'::jsonb WHERE code = 'appearance'")
    }
    console.log('✅ Modules table created')

    await db.query(`
      CREATE TABLE IF NOT EXISTS bug_reports (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title VARCHAR(200) NOT NULL,
        description TEXT,
        screenshot_s3_key VARCHAR(500),
        page_url TEXT,
        browser_info TEXT,
        status VARCHAR(20) DEFAULT 'new',
        priority VARCHAR(20) DEFAULT 'medium',
        admin_comment TEXT,
        reviewed_at TIMESTAMP,
        reviewed_by INTEGER REFERENCES users(id),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `).catch(e => console.log('  - bug_reports:', e.message))
    console.log('  ✓ bug_reports')
    await db.query('ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS user_reply TEXT').catch(() => {})
    await db.query('ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS actions JSONB').catch(() => {})
    await db.query("ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS image_s3_keys TEXT[] NOT NULL DEFAULT '{}'").catch(() => {})
    await db.query('ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS user_reply_at TIMESTAMPTZ').catch(() => {})
    await db.query('ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS user_reply_by INTEGER REFERENCES users(id) ON DELETE SET NULL').catch(() => {})

    console.log('Creating notification tables...')
    await db.query(`
      CREATE TABLE IF NOT EXISTS notification_queue (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type VARCHAR(100) NOT NULL,
        channel VARCHAR(20) NOT NULL DEFAULT 'email',
        data JSONB DEFAULT '{}',
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        send_at TIMESTAMP WITH TIME ZONE,
        sent_at TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_notification_queue_status ON notification_queue (status, send_at)').catch(() => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_notification_queue_user ON notification_queue (user_id, read_at)').catch(() => {})
    try {
      await db.query(`ALTER TABLE notification_queue ADD COLUMN IF NOT EXISTS read_at TIMESTAMP WITH TIME ZONE`)
    } catch (e) {}
    console.log('  ✓ notification_queue')
    console.log('✅ Notification tables created')

    await db.query(`
      CREATE TABLE IF NOT EXISTS app_banners (
        id SERIAL PRIMARY KEY,
        scope VARCHAR(10) NOT NULL CHECK (scope IN ('global','org')),
        organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
        level VARCHAR(10) NOT NULL DEFAULT 'info' CHECK (level IN ('info','warning','danger')),
        text TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        updated_by INTEGER REFERENCES users(id),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        CHECK ((scope = 'global' AND organization_id IS NULL) OR
               (scope = 'org' AND organization_id IS NOT NULL))
      )
    `).catch(e => console.log('  - app_banners:', e.message))
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_banner_scope
      ON app_banners (scope, COALESCE(organization_id, 0))
    `).catch(e => console.log('  - uq_banner_scope:', e.message))
    console.log('  ✓ app_banners')


    try {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS keycloak_guid VARCHAR(255) UNIQUE`)
      console.log('  ✓ keycloak_guid column')
    } catch (e) {
      if (!e.message.includes('already exists')) {
        console.log('  - keycloak_guid:', e.message)
      }
    }

    await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_keycloak_guid ON users(keycloak_guid) WHERE keycloak_guid IS NOT NULL`)
      .catch(e => console.log('  - idx_users_keycloak_guid:', e.message))
    console.log('  ✓ idx_users_keycloak_guid')

    const extraIndexes = [
      'CREATE INDEX IF NOT EXISTS idx_surveys_status_created ON surveys(status, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_survey_questions_survey_order ON survey_questions(survey_id, order_index)',
      'CREATE INDEX IF NOT EXISTS idx_survey_responses_survey_user ON survey_responses(survey_id, user_id)',
      'CREATE INDEX IF NOT EXISTS idx_survey_answers_response ON survey_answers(response_id)',
      'CREATE INDEX IF NOT EXISTS idx_onboarding_templates_dept_pos ON onboarding_templates(department_id, position)',
      'CREATE INDEX IF NOT EXISTS idx_eod_onboarding ON employee_onboarding_documents(onboarding_id)',
      'CREATE INDEX IF NOT EXISTS idx_eo_user_active ON employee_onboarding(user_id) WHERE completed_at IS NULL',
      'CREATE INDEX IF NOT EXISTS idx_users_status ON users(status)',
      'CREATE INDEX IF NOT EXISTS idx_timesheet_entries_timesheet ON timesheet_entries(timesheet_id)',
    ]
    for (const sql of extraIndexes) {
      await db.query(sql).catch(e => console.log('  - extra index skipped:', e.message))
    }
    console.log('  ✓ extra performance indexes')

    await migrateTravelChildren(db)
    await migrateTravelBalance(db)
    await migrateMailingTables(db)
    await migrateRestrictionTags(db)
    await migrateApprovalHierarchy(db)
    await migrateAvatarUrls(db)
    await migrateVacationDayRules(db)

    console.log('Adding multi-tenancy organization_id columns...')
    const orgScopedTables = [
      'departments', 'vacation_balances', 'vacation_requests',
      'vacation_request_status_history', 'vacation_restrictions', 'vacation_types',
      'document_templates', 'surveys', 'survey_questions', 'survey_responses',
      'survey_answers', 'onboarding_templates', 'employee_onboarding',
      'employee_onboarding_documents', 'skills_dictionary', 'company_projects',
      'projects', 'user_documents', 'project_documents', 'project_folders',
      'timesheets', 'timesheet_entries', 'hr_hierarchy', 'department_hierarchy',
      'mailing_campaigns', 'mailing_campaign_recipients', 'modules', 'system_settings',
    ]
    for (const table of orgScopedTables) {
      await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS organization_id INTEGER`)
        .catch(e => console.log(`  - ${table}.organization_id:`, e.message))
    }
    console.log(`  ✓ organization_id added to ${orgScopedTables.length} tables`)

    await db.query(`ALTER TABLE vacation_types DROP CONSTRAINT IF EXISTS vacation_types_code_key`).catch(() => {})
    await db.query(`ALTER TABLE vacation_types ADD CONSTRAINT vacation_types_code_org_key UNIQUE (code, organization_id)`).catch(() => {})
    await db.query(`
      INSERT INTO vacation_types (code, name, organization_id)
      SELECT vt.code, vt.name, o.id
      FROM vacation_types vt
      CROSS JOIN organizations o
      WHERE o.is_active = true
        AND NOT EXISTS (
          SELECT 1 FROM vacation_types vt2
          WHERE vt2.organization_id = o.id AND vt2.code = vt.code
        )
        AND (vt.organization_id = 1 OR vt.organization_id IS NULL)
      ON CONFLICT DO NOTHING
    `).catch(e => console.log('  - vacation_types per-org copy:', e.message))
    console.log('  ✓ vacation_types copied to all active orgs')

    await db.query(`
      INSERT INTO organizations (name, slug, inn, is_active)
      VALUES ('Основная организация', 'default', NULL, true)
      ON CONFLICT (slug) DO NOTHING
    `)
    console.log('  ✓ default organization ensured')

    for (const table of orgScopedTables) {
      await db.query(`UPDATE ${table} SET organization_id = 1 WHERE organization_id IS NULL`)
        .catch(() => {})
    }
    console.log('  ✓ organization_id backfilled to org 1')

    await db.query(`
      INSERT INTO user_organizations (user_id, org_id, org_role, is_active)
      SELECT u.id, 1,
        CASE u.role
          WHEN 'employee' THEN 'employee'::org_role_enum
          WHEN 'manager' THEN 'manager'::org_role_enum
          WHEN 'hr' THEN 'hr'::org_role_enum
          WHEN 'admin' THEN 'admin'::org_role_enum
          WHEN 'director' THEN 'admin'::org_role_enum
          WHEN 'superadmin' THEN 'admin'::org_role_enum
          ELSE 'employee'::org_role_enum
        END,
        true
      FROM users u
      WHERE NOT EXISTS (
        SELECT 1 FROM user_organizations uo WHERE uo.user_id = u.id AND uo.org_id = 1
      )
    `).catch(e => console.log('  - user_organizations backfill:', e.message))
    console.log('  ✓ user_organizations populated')

    await db.query(`
      ALTER TABLE user_organizations ADD COLUMN IF NOT EXISTS is_primary BOOLEAN DEFAULT false
    `).catch(e => console.log('  - user_organizations is_primary:', e.message))

    await db.query(`
      UPDATE user_organizations SET is_primary = true
      WHERE id IN (
        SELECT DISTINCT ON (user_id) id
        FROM user_organizations
        WHERE is_active = true AND user_id NOT IN (
          SELECT user_id FROM user_organizations WHERE is_primary = true
        )
        ORDER BY user_id, created_at ASC
      )
    `).catch(e => console.log('  - user_organizations primary backfill:', e.message))
    console.log('  ✓ user_organizations is_primary backfilled')

    for (const table of orgScopedTables) {
      await db.query(`ALTER TABLE ${table} ALTER COLUMN organization_id SET DEFAULT 1`).catch(() => {})
      await db.query(`ALTER TABLE ${table} ALTER COLUMN organization_id SET NOT NULL`)
        .catch(e => console.log(`  - ${table} NOT NULL:`, e.message))
    }
    console.log('  ✓ organization_id NOT NULL + DEFAULT 1')

    await db.query('CREATE INDEX IF NOT EXISTS idx_user_organizations_user ON user_organizations(user_id)').catch(() => {})
    await db.query('CREATE INDEX IF NOT EXISTS idx_user_organizations_org ON user_organizations(org_id)').catch(() => {})
    for (const table of orgScopedTables) {
      await db.query(`CREATE INDEX IF NOT EXISTS idx_${table}_org ON ${table}(organization_id)`).catch(() => {})
    }
    console.log('  ✓ multi-tenancy indexes created')
    console.log('✅ Multi-tenancy migration completed')

    await db.query(`
      CREATE TABLE IF NOT EXISTS department_transfers (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        from_department_id INTEGER,
        to_department_id INTEGER,
        to_department_name TEXT,
        to_organization_name TEXT,
        transferred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
      );
      CREATE INDEX IF NOT EXISTS idx_department_transfers_from
        ON department_transfers (from_department_id, user_id, transferred_at);
      CREATE INDEX IF NOT EXISTS idx_department_transfers_to
        ON department_transfers (to_department_id, user_id, id);

      CREATE OR REPLACE FUNCTION record_department_transfer() RETURNS TRIGGER AS $$
      DECLARE
        employee_id INTEGER;
        membership_org INTEGER;
      BEGIN
        IF TG_TABLE_NAME = 'users' THEN
          employee_id := NEW.id;
        ELSE
          employee_id := NEW.user_id;
          membership_org := NEW.org_id;
        END IF;
        INSERT INTO department_transfers (
          user_id, from_department_id, to_department_id, to_department_name, to_organization_name
        )
        SELECT employee_id, OLD.department_id, d.id, d.name, o.name
        FROM departments d JOIN organizations o ON o.id = d.organization_id
        WHERE d.id = NEW.department_id
          AND (membership_org IS NULL OR (
            d.organization_id = membership_org
            AND EXISTS (SELECT 1 FROM departments source WHERE source.id = OLD.department_id AND source.organization_id = d.organization_id)
          ));
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS record_user_department_transfer ON users;
      CREATE TRIGGER record_user_department_transfer AFTER UPDATE OF department_id ON users
        FOR EACH ROW WHEN (
          OLD.department_id IS NOT NULL AND NEW.department_id IS NOT NULL
          AND OLD.department_id <> NEW.department_id
        ) EXECUTE FUNCTION record_department_transfer();

      DROP TRIGGER IF EXISTS record_membership_department_transfer ON user_organizations;
      CREATE TRIGGER record_membership_department_transfer AFTER UPDATE OF department_id ON user_organizations
        FOR EACH ROW WHEN (
          OLD.is_active AND NEW.is_active AND OLD.department_id IS NOT NULL AND NEW.department_id IS NOT NULL
          AND OLD.department_id <> NEW.department_id
        ) EXECUTE FUNCTION record_department_transfer();

      CREATE OR REPLACE FUNCTION record_department_membership_exit() RETURNS TRIGGER AS $$
      BEGIN
        INSERT INTO department_transfers (
          user_id, from_department_id, to_department_id, to_department_name, to_organization_name
        )
        SELECT u.id, source.id, destination.id, destination.name, destination.organization_name
        FROM users u JOIN departments source
          ON source.id = COALESCE(OLD.department_id, u.department_id) AND source.organization_id = OLD.org_id
        LEFT JOIN LATERAL (
          SELECT d.id, d.name, o.name AS organization_name
          FROM user_organizations m JOIN departments d
            ON d.id = COALESCE(m.department_id, u.department_id) AND d.organization_id = m.org_id
          JOIN organizations o ON o.id = m.org_id
          WHERE m.user_id = u.id AND m.is_active AND m.org_id <> OLD.org_id
          ORDER BY m.is_primary DESC NULLS LAST, (d.id = u.department_id) DESC NULLS LAST, m.id
          LIMIT 1
        ) destination ON true
        WHERE u.id = OLD.user_id AND NOT EXISTS (
          SELECT 1 FROM department_transfers exit
          WHERE exit.user_id = u.id AND exit.from_department_id = source.id
            AND exit.id > COALESCE(
              (SELECT max(arrival.id) FROM department_transfers arrival
               WHERE arrival.user_id = u.id AND arrival.to_department_id = source.id), 0
            )
        );
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS record_membership_deactivation ON user_organizations;
      CREATE TRIGGER record_membership_deactivation AFTER UPDATE OF is_active ON user_organizations
        FOR EACH ROW WHEN (OLD.is_active AND NEW.is_active IS NOT TRUE)
        EXECUTE FUNCTION record_department_membership_exit();

      DROP TRIGGER IF EXISTS record_membership_removal ON user_organizations;
      CREATE TRIGGER record_membership_removal AFTER DELETE ON user_organizations
        FOR EACH ROW WHEN (OLD.is_active)
        EXECUTE FUNCTION record_department_membership_exit();

      CREATE OR REPLACE FUNCTION record_department_membership_return() RETURNS TRIGGER AS $$
      BEGIN
        INSERT INTO department_transfers (
          user_id, to_department_id, to_department_name, to_organization_name
        )
        SELECT u.id, d.id, d.name, o.name
        FROM users u JOIN departments d
          ON d.id = COALESCE(NEW.department_id, u.department_id) AND d.organization_id = NEW.org_id
        JOIN organizations o ON o.id = d.organization_id
        WHERE u.id = NEW.user_id AND EXISTS (
          SELECT 1 FROM department_transfers exit
          WHERE exit.user_id = u.id AND exit.from_department_id = d.id
            AND exit.id > COALESCE(
              (SELECT max(arrival.id) FROM department_transfers arrival
               WHERE arrival.user_id = u.id AND arrival.to_department_id = d.id), 0
            )
        );
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS record_membership_reinstatement ON user_organizations;
      CREATE TRIGGER record_membership_reinstatement AFTER UPDATE OF is_active ON user_organizations
        FOR EACH ROW WHEN (OLD.is_active IS NOT TRUE AND NEW.is_active)
        EXECUTE FUNCTION record_department_membership_return();

      DROP TRIGGER IF EXISTS record_membership_addition ON user_organizations;
      CREATE TRIGGER record_membership_addition AFTER INSERT ON user_organizations
        FOR EACH ROW WHEN (NEW.is_active)
        EXECUTE FUNCTION record_department_membership_return();
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS timesheet_days (
        timesheet_id INTEGER NOT NULL REFERENCES timesheets(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('submitted', 'approved', 'returned')),
        revision INTEGER NOT NULL DEFAULT 1,
        employee_ids INTEGER[] NOT NULL DEFAULT '{}',
        submitted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        reason TEXT,
        PRIMARY KEY (timesheet_id, date)
      )
    `)
    await db.query(`
      UPDATE timesheet_entries te SET organization_id = d.organization_id
      FROM timesheets t JOIN departments d ON d.id = t.department_id,
           user_organizations uo JOIN users u ON u.id = uo.user_id
      WHERE te.timesheet_id = t.id AND te.organization_id = 1 AND d.organization_id <> 1
        AND (t.organization_id = d.organization_id OR (t.organization_id = 1 AND t.created_by IS NULL))
        AND uo.user_id = te.employee_id AND uo.org_id = d.organization_id
        AND COALESCE(uo.department_id, u.department_id) = d.id
    `)
    await db.query(`
      UPDATE timesheets t SET organization_id = d.organization_id
      FROM departments d
      WHERE d.id = t.department_id AND t.organization_id = 1 AND d.organization_id <> 1
        AND t.created_by IS NULL
    `)
    await db.query(`
      INSERT INTO timesheet_days (timesheet_id, date, status)
      SELECT DISTINCT t.id, te.date, 'submitted'
      FROM timesheets t JOIN timesheet_entries te ON te.timesheet_id = t.id AND te.organization_id = t.organization_id
      JOIN departments d ON d.id = t.department_id AND d.organization_id = t.organization_id
      JOIN users u ON u.id = te.employee_id
      JOIN user_organizations uo ON uo.user_id = u.id AND uo.org_id = t.organization_id
        AND COALESCE(uo.department_id, u.department_id) = t.department_id
      WHERE t.status = 'draft' AND te.is_submitted AND NOT te.is_automatic AND te.code <> ALL($1::text[])
        AND EXTRACT(YEAR FROM te.date) = t.year AND EXTRACT(MONTH FROM te.date) = t.month
      ON CONFLICT (timesheet_id, date) DO NOTHING
    `, [[...VACATION_TIMESHEET_CODES, 'ОТ', 'ОД', 'У', 'ОЖ', 'В']])


    console.log('Creating module_overrides table...')
    await db.query(`
      CREATE TABLE IF NOT EXISTS module_overrides (
        id SERIAL PRIMARY KEY,
        org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        module_code VARCHAR(50) NOT NULL,
        name VARCHAR(255),
        settings JSONB DEFAULT '{}',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(org_id, module_code)
      )
    `).catch(e => console.log('  - module_overrides:', e.message))
    await db.query('CREATE INDEX IF NOT EXISTS idx_module_overrides_org ON module_overrides(org_id)').catch(() => {})
    await db.query('ALTER TABLE module_overrides ADD COLUMN IF NOT EXISTS is_enabled_override BOOLEAN').catch(() => {})
    console.log('  ✓ module_overrides')

    await db.query(`ALTER TABLE modules ALTER COLUMN organization_id DROP NOT NULL`).catch(() => {})
    await db.query(`ALTER TABLE modules ALTER COLUMN organization_id SET DEFAULT NULL`).catch(() => {})
    await db.query(`ALTER TABLE system_settings ALTER COLUMN organization_id DROP NOT NULL`).catch(() => {})
    await db.query(`ALTER TABLE system_settings ALTER COLUMN organization_id SET DEFAULT NULL`).catch(() => {})
    console.log('  ✓ modules + system_settings organization_id nullable')

    const moduleCols = await db.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'modules' AND column_name = 'organization_id'
    `)
    if (moduleCols.rows.length > 0) {
      const dupModules = await db.query(`
        SELECT code, COUNT(*) as cnt FROM modules GROUP BY code HAVING COUNT(*) > 1
      `)
      for (const dup of dupModules.rows) {
        const perOrg = await db.query(
          `SELECT id, organization_id, name, settings FROM modules WHERE code = $1 AND organization_id IS NOT NULL ORDER BY id`,
          [dup.code]
        )
        for (const row of perOrg.rows) {
          if (row.name || (row.settings && Object.keys(row.settings).length > 0)) {
            await db.query(`
              INSERT INTO module_overrides (org_id, module_code, name, settings)
              VALUES ($1, $2, $3, $4)
              ON CONFLICT (org_id, module_code) DO UPDATE SET name = EXCLUDED.name, settings = EXCLUDED.settings
            `, [row.organization_id, dup.code, row.name, JSON.stringify(row.settings || {})]).catch(() => {})
          }
        }
        await db.query(`DELETE FROM modules WHERE code = $1 AND organization_id IS NOT NULL`, [dup.code])
      }
      await db.query(`UPDATE modules SET organization_id = NULL WHERE organization_id IS NOT NULL`)
      console.log('  ✓ modules migrated to global (organization_id = NULL)')
    }

    await db.query(`
      INSERT INTO module_overrides (org_id, module_code, settings)
      SELECT 1, code, settings FROM modules
      WHERE NOT EXISTS (
        SELECT 1 FROM module_overrides mo WHERE mo.org_id = 1 AND mo.module_code = modules.code
      ) AND modules.settings IS NOT NULL AND modules.settings != '{}'::jsonb
    `).catch(() => {})

    await db.query(`
      UPDATE system_settings SET organization_id = NULL WHERE organization_id = 1
    `).catch(() => {})
    console.log('  ✓ system_settings migrated to global (NULL)')

    console.log('✅ Module overrides + global settings migration completed')

    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false`)
    await db.query(`ALTER TABLE departments ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false`)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_users_is_test ON users(is_test) WHERE is_test`)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_departments_is_test ON departments(is_test) WHERE is_test`)
    await db.query(`ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS real_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL`).catch(() => {})
    console.log('  ✓ test contour (users.is_test, departments.is_test, audit_log.real_user_id)')

    await db.query(`ALTER TABLE hr_hierarchy ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1`).catch(() => {})
    console.log('  ✓ hr_hierarchy.version (optimistic locking)')

    await migrateUserSessions(db)
    await migratePushSubscriptions(db)
    await migrateCalendarHolidays(db)
    await migrateInstructionVideos(db)
    await migrateMembershipDepartmentSync(db)
    await migrateVacationSettings(db)
    await migrateTimesheetFeatures(db)
    await migrateTimesheetStaffNumbers(db)
    await db.query(`
      UPDATE timesheet_days td
      SET status = 'approved'
      WHERE td.status = 'submitted' AND td.revision = 1
        AND EXISTS (
          SELECT 1 FROM timesheet_audit a
          WHERE a.timesheet_id = td.timesheet_id AND a.action = 'Импорт'
            AND a.actor_id IS NOT DISTINCT FROM td.submitted_by
        )
    `)
    await migrateDayOffs(db)
    await migrateVacationTypeRules(db)
    await migrateTimesheetCodes(db)
    await migrateKnowledgeBase(db)
    await migratePermissionsMatrix(db)
    await migrateNotificationDelivery(db)
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS second_name VARCHAR(300)')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS name_genitive JSONB')
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS name_genitive TEXT')
    await db.query('ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS reference_document_key TEXT')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ldap_dn TEXT')
    await db.query("ALTER TABLE departments ADD COLUMN IF NOT EXISTS ldap_ous TEXT[] NOT NULL DEFAULT '{}'")
    await db.query('CREATE INDEX IF NOT EXISTS idx_departments_ldap_ous ON departments USING GIN (ldap_ous)')
    await db.query(`CREATE TABLE IF NOT EXISTS position_genitives (
      name VARCHAR(255) PRIMARY KEY,
      genitive VARCHAR(255) NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )`)
    await db.query("DELETE FROM system_settings WHERE key LIKE 'login_stat%' OR key IN ('login_show_stats', 'company_name')")

    await migrateDeployment(db)

    console.log('✅ Migrations completed successfully')
    console.log('Database "worker_cabinet" ready')

  } catch (error) {
    console.error('❌ Migration error:', error)
    throw error
  } finally {
    db.release()
    await pool.end()
  }
}

async function migrateUserSessions(db) {
  console.log('Checking user_sessions table (app-native refresh sessions)...')
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        refresh_token_hash VARCHAR(64) NOT NULL UNIQUE,
        login_method VARCHAR(20) NOT NULL DEFAULT 'password',
        ip_address VARCHAR(64),
        user_agent TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        last_used_at TIMESTAMP NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMP NOT NULL,
        revoked_at TIMESTAMP
      )
    `)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id)`)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_user_sessions_refresh_hash ON user_sessions(refresh_token_hash)`)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_user_sessions_created_at ON user_sessions(created_at)`)
    await db.query(`ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS previous_refresh_token_hash VARCHAR(64)`)
    await db.query(`ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS rotated_at TIMESTAMP`)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_user_sessions_previous_refresh_hash ON user_sessions(previous_refresh_token_hash)`)
    console.log('  ✓ user_sessions ready')
  } catch (e) {
    console.log('  - user_sessions:', e.message)
  }
}

async function migratePushSubscriptions(db) {
  console.log('Checking push_subscriptions table (Web Push)...')
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        keys JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id)`)
    console.log('  ✓ push_subscriptions ready')
  } catch (e) {
    console.log('  - push_subscriptions:', e.message)
  }
}

async function migrateInstructionVideos(db) {
  console.log('Checking instruction_videos table (видеоинструкции)...')
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS instruction_videos (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        audience VARCHAR(20) NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'manager')),
        placement VARCHAR(40),
        sort_order INTEGER NOT NULL DEFAULT 0,
        video_key TEXT NOT NULL,
        video_mime VARCHAR(100),
        video_size BIGINT,
        poster_key TEXT,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_instruction_videos_active ON instruction_videos(is_active, sort_order)`)
    console.log('  ✓ instruction_videos ready')
  } catch (e) {
    console.log('  - instruction_videos:', e.message)
  }
}

async function migrateCalendarHolidays(db) {
  console.log('Checking calendar_holidays table (производственный календарь)...')
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS calendar_holidays (
        day DATE PRIMARY KEY,
        year INTEGER NOT NULL,
        description TEXT
      )
    `)
    await db.query(`CREATE INDEX IF NOT EXISTS idx_calendar_holidays_year ON calendar_holidays(year)`)

    await db.query(`ALTER TABLE calendar_holidays ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'holiday'`)
    await db.query(`ALTER TABLE calendar_holidays ADD COLUMN IF NOT EXISTS manual BOOLEAN NOT NULL DEFAULT false`)

    for (const [year, days] of Object.entries(PRODUCTION_CALENDAR)) {
      const seeded = await db.query('SELECT 1 FROM calendar_holidays WHERE year = $1 AND NOT manual LIMIT 1', [Number(year)])
      if (seeded.rows.length) continue
      for (const [day, kind, description] of days) {
        await db.query(
          'INSERT INTO calendar_holidays (day, year, description, kind) VALUES ($1, $2, $3, $4) ON CONFLICT (day) DO NOTHING',
          [day, Number(year), description, kind]
        )
      }
      console.log(`  ✓ calendar_holidays ${year}: ${days.length} дат`)
    }
  } catch (e) {
    console.log('  - calendar_holidays:', e.message)
  }
}

// Auto-run when executed directly (node src/db/migrate.js)
const __filename = typeof import.meta !== 'undefined' ? new URL(import.meta.url).pathname : '';
const isMainModule = typeof process !== 'undefined' && process.argv[1] && (
  process.argv[1] === __filename ||
  process.argv[1].endsWith('/migrate.js') ||
  process.argv[1].endsWith('\\migrate.js')
)

if (isMainModule) {
  runMigrations()
}

export { runMigrations, migrateCalendarHolidays }

async function migrateMailingTables(db) {
  console.log('Creating mailing tables...')
  await db.query(`
    CREATE TABLE IF NOT EXISTS mailing_campaigns (
      id SERIAL PRIMARY KEY,
      title VARCHAR(200) NOT NULL,
      message TEXT NOT NULL,
      images JSONB DEFAULT '[]',
      channel VARCHAR(20) NOT NULL DEFAULT 'email',
      created_by INTEGER REFERENCES users(id),
      recipient_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `).catch(e => console.log('  - mailing_campaigns:', e.message))
  await db.query(`
    CREATE TABLE IF NOT EXISTS mailing_campaign_recipients (
      id SERIAL PRIMARY KEY,
      campaign_id INTEGER NOT NULL REFERENCES mailing_campaigns(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      error TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(campaign_id, user_id)
    )
  `).catch(e => console.log('  - mailing_campaign_recipients:', e.message))
  console.log('  ✓ mailing tables ready')
}

async function migrateApprovalHierarchy(db) {
  console.log('Checking approval hierarchy columns...')
  try {
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES departments(id) ON DELETE SET NULL')
    await db.query('CREATE INDEX IF NOT EXISTS idx_departments_parent ON departments(parent_id)')
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS parent_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL')
    await db.query('CREATE INDEX IF NOT EXISTS idx_departments_parent_user ON departments(parent_user_id)')
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS vac_parent_sees_child BOOLEAN NOT NULL DEFAULT true')
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS vac_child_sees_parent BOOLEAN NOT NULL DEFAULT true')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS vac_parent_sees_child BOOLEAN NOT NULL DEFAULT true')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS vac_child_sees_parent BOOLEAN NOT NULL DEFAULT true')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS travel_available_from DATE')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS hide_department_in_documents BOOLEAN NOT NULL DEFAULT false')
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS vac_parent_approves BOOLEAN NOT NULL DEFAULT true')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS vac_parent_approves BOOLEAN NOT NULL DEFAULT true')
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS vac_parent_head_approves BOOLEAN NOT NULL DEFAULT false')
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS emp_parent_sees_child BOOLEAN NOT NULL DEFAULT false')
    await db.query('ALTER TABLE departments ADD COLUMN IF NOT EXISTS emp_child_sees_parent BOOLEAN NOT NULL DEFAULT false')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS emp_parent_sees_child BOOLEAN NOT NULL DEFAULT false')
    await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS emp_child_sees_parent BOOLEAN NOT NULL DEFAULT false')
    await db.query('ALTER TABLE organizations ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL')
    await db.query('CREATE INDEX IF NOT EXISTS idx_organizations_parent ON organizations(parent_id)')
    await db.query('ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS approver_id INTEGER REFERENCES users(id) ON DELETE SET NULL')
    await db.query('CREATE INDEX IF NOT EXISTS idx_vacation_requests_approver ON vacation_requests(approver_id)')
    console.log('  ✓ approval hierarchy (departments.parent_id/parent_user_id, organizations.parent_id, vacation_requests.approver_id)')
  } catch (e) {
    console.log('  - approval hierarchy:', e.message)
  }
}

async function migrateTravelChildren(db) {
  console.log('Checking travel_children JSONB column...')
  try {
    await db.query('ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS travel_children JSONB DEFAULT \'[]\'')
    await db.query('ALTER TABLE vacation_requests ADD COLUMN IF NOT EXISTS travel_children_count INTEGER DEFAULT 0')
    console.log('  ✓ travel_children + travel_children_count ready')
  } catch (e) {
    console.log('  - travel_children:', e.message)
  }
}

async function migrateRestrictionTags(db) {
  console.log('Checking vacation_restrictions tag_ids column...')
  try {
    await db.query("ALTER TABLE vacation_restrictions ADD COLUMN IF NOT EXISTS tag_ids INTEGER[] DEFAULT '{}'")
    console.log('  ✓ vacation_restrictions.tag_ids ready')
  } catch (e) {
    console.log('  - vacation_restrictions tag_ids:', e.message)
  }
  console.log('Checking vacation_restrictions department_id nullability...')
  try {
    await db.query('ALTER TABLE vacation_restrictions ALTER COLUMN department_id DROP NOT NULL')
    console.log('  ✓ vacation_restrictions.department_id nullable (org-wide tag rules)')
  } catch (e) {
    console.log('  - vacation_restrictions department_id:', e.message)
  }
  console.log('Converting legacy pair-type restrictions to group (max_concurrent=1)...')
  try {
    const result = await db.query(
      "UPDATE vacation_restrictions SET restriction_type = 'group', max_concurrent = COALESCE(max_concurrent, 1) WHERE restriction_type = 'pair'",
    )
    console.log(`  ✓ converted ${result.rowCount} pair restriction(s) to group`)
  } catch (e) {
    console.log('  - vacation_restrictions pair→group:', e.message)
  }
}

async function migrateTravelBalance(db) {
  console.log('Checking travel balance logic...')
  const balResult = await db.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'vacation_balances' AND column_name = 'travel_next_available_date'
  `)

  if (balResult.rows.length > 0) {
    const initialized = await db.query(`
      SELECT COUNT(*) as cnt FROM vacation_balances
      WHERE travel_next_available_date IS NOT NULL
    `)

    if (initialized.rows[0].cnt === 0) {
      console.log('  Initializing travel_next_available_date from hire_date + 2 years...')
      await db.query(`
        UPDATE vacation_balances vb
        SET travel_next_available_date = (
          SELECT u.hire_date + INTERVAL '2 years'
          FROM users u WHERE u.id = vb.user_id
        )
        WHERE vb.travel_last_used_date IS NULL
      `)
      console.log('  ✓ travel_next_available_date initialized')
    } else {
      console.log('  ✓ travel_next_available_date (already set)')
    }
  } else {
    console.log('  - travel columns not found, skipping')
  }
}

async function migrateAvatarUrls(db) {
  console.log('Checking avatar S3 urls...')
  const publicUrl = (process.env.S3_PUBLIC_URL || '').replace(/\/+$/, '')
  if (!publicUrl) {
    console.log('  ✓ avatar urls (S3_PUBLIC_URL not set, skipped)')
    return
  }
  const bucket = process.env.S3_BUCKET || 'worker-cabinet-docs'
  const from = `${process.env.S3_ENDPOINT || 'http://localhost:9000'}/${bucket}/`
  const to = `${publicUrl}/${bucket}/`
  const escapeLike = (s) => s.replace(/[\\%_]/g, (m) => '\\' + m)
  try {
    const result = await db.query(
      `UPDATE users SET avatar = REPLACE(avatar, $1, $2) WHERE avatar LIKE $3 ESCAPE '\\'`,
      [from, to, escapeLike(from) + '%']
    )
    console.log(`  ✓ avatar urls rewritten to public prefix: ${result.rowCount}`)
  } catch (e) {
    console.log('  - avatar urls:', e.message)
  }
}

async function migrateVacationDayRules(db) {
  console.log('Checking vacation_day_rules table...')
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS vacation_day_rules (
        id SERIAL PRIMARY KEY,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        position VARCHAR(255),
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        days INTEGER NOT NULL CHECK (days >= 0),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        CHECK (NOT (position IS NOT NULL AND user_id IS NOT NULL))
      )
    `)
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_vdr_org_position
      ON vacation_day_rules (organization_id, position) WHERE position IS NOT NULL
    `)
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_vdr_org_user
      ON vacation_day_rules (organization_id, user_id) WHERE user_id IS NOT NULL
    `)
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_vdr_org_default
      ON vacation_day_rules (organization_id) WHERE position IS NULL AND user_id IS NULL
    `)
    await db.query(`ALTER TABLE vacation_day_rules ADD COLUMN IF NOT EXISTS group_id UUID`)
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_vdr_group_id
      ON vacation_day_rules (organization_id, group_id) WHERE group_id IS NOT NULL
    `)
    console.log('  ✓ vacation_day_rules ready')
  } catch (e) {
    console.log('  - vacation_day_rules:', e.message)
  }
}

async function migrateMembershipDepartmentSync(db) {
  try {
    const synced = await db.query(`
      UPDATE user_organizations uo SET department_id = u.department_id
      FROM users u JOIN departments d ON d.id = u.department_id
      WHERE uo.user_id = u.id AND uo.org_id = d.organization_id AND uo.department_id IS DISTINCT FROM u.department_id
    `)
    if (synced.rowCount > 0) console.log(`  ✓ user_organizations.department_id synced for ${synced.rowCount} memberships`)
  } catch (e) {
    console.log('  - membership department sync:', e.message)
  }
}

export async function migrateNotificationDelivery(db) {
  for (const column of [
    'next_attempt_at TIMESTAMPTZ',
    'locked_at TIMESTAMPTZ',
    'push_status VARCHAR(20)',
    'push_locked_at TIMESTAMPTZ',
    'push_sent_at TIMESTAMPTZ',
    'email_recipient TEXT',
    'email_subject TEXT',
    'email_message_id TEXT',
    'email_last_attempt_at TIMESTAMPTZ',
  ]) {
    await db.query(`ALTER TABLE notification_queue ADD COLUMN IF NOT EXISTS ${column}`)
  }
  await db.query(`CREATE INDEX IF NOT EXISTS idx_notification_queue_email_due ON notification_queue (next_attempt_at, id)
    WHERE channel = 'email' AND status IN ('pending', 'processing')`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_notification_queue_push_due ON notification_queue (id)
    WHERE push_status IN ('pending', 'processing')`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_notification_queue_email_log ON notification_queue (created_at DESC, id DESC)
    WHERE channel = 'email'`)
  await db.query(`
    CREATE OR REPLACE FUNCTION notify_notification_created() RETURNS trigger AS $$
    BEGIN
      PERFORM pg_notify('notification_created', json_build_object('id', NEW.id, 'user_id', NEW.user_id)::text);
      RETURN NEW;
    END
    $$ LANGUAGE plpgsql
  `)
  await db.query('DROP TRIGGER IF EXISTS trg_notification_created ON notification_queue')
  await db.query(`CREATE TRIGGER trg_notification_created AFTER INSERT ON notification_queue
    FOR EACH ROW EXECUTE FUNCTION notify_notification_created()`)

  const applied = (await db.query("SELECT value FROM system_settings WHERE key = 'notification_delivery_version'")).rows[0]?.value
  if (applied !== '2') {
    const cancelled = await db.query(
      `UPDATE notification_queue SET status = 'cancelled', error = 'Не отправлено до перехода на новую доставку', updated_at = NOW()
       WHERE channel = 'email' AND status IN ('pending', 'processing', 'failed')`
    )
    await db.query(
      `INSERT INTO system_settings (key, value, description) VALUES ('notification_delivery_version', '2', 'Версия доставки уведомлений')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    )
    console.log(`  ✓ notification delivery v2: ${cancelled.rowCount} old undelivered emails cancelled`)
  }
  console.log('  ✓ notification delivery')
}

async function migrateKnowledgeBase(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS knowledge_categories (
      id SERIAL PRIMARY KEY,
      organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
      name VARCHAR(200) NOT NULL,
      sort_order INTEGER DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `).catch(e => console.log('  - knowledge_categories:', e.message))
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_knowledge_categories_org_name ON knowledge_categories (organization_id, name)`).catch(() => {})
  await db.query(`
    CREATE TABLE IF NOT EXISTS knowledge_articles (
      id SERIAL PRIMARY KEY,
      organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
      category_id INTEGER REFERENCES knowledge_categories(id) ON DELETE SET NULL,
      title VARCHAR(300) NOT NULL,
      content TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
      author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      views INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `).catch(e => console.log('  - knowledge_articles:', e.message))
  await db.query(`CREATE INDEX IF NOT EXISTS idx_knowledge_articles_category ON knowledge_articles (category_id)`).catch(() => {})
  await db.query(`CREATE INDEX IF NOT EXISTS idx_knowledge_articles_status ON knowledge_articles (status)`).catch(() => {})
  console.log('  ✓ knowledge base')
}

async function migratePermissionsMatrix(db) {
  const MATRIX_VERSION = '2'
  for (const p of PERMISSIONS) {
    const inserted = await db.query(
      `INSERT INTO permissions (code, name, module) VALUES ($1, $2, $3)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, module = EXCLUDED.module
       RETURNING (xmax = 0) AS created`,
      [p.code, p.name, p.module]
    )
    if (inserted.rows[0].created) await grantDefaults(db, p)
  }
  await db.query('DELETE FROM permissions WHERE code <> ALL($1)', [PERMISSION_CODES])

  const applied = (await db.query("SELECT value FROM system_settings WHERE key = 'permissions_matrix_version'")).rows[0]?.value
  if (applied !== MATRIX_VERSION) {
    await db.query("DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE is_system)")
    for (const p of PERMISSIONS) await grantDefaults(db, p)
    await db.query(
      `INSERT INTO system_settings (key, value, description) VALUES ('permissions_matrix_version', $1, 'Версия матрицы прав по умолчанию')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [MATRIX_VERSION]
    )
    console.log('  ✓ permissions matrix reset to defaults (v' + MATRIX_VERSION + ')')
  }
  console.log('  ✓ permissions matrix')
}

async function grantDefaults(db, permission) {
  await db.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT r.id, p.id FROM roles r, permissions p
     WHERE r.name = ANY($1) AND p.code = $2
     ON CONFLICT DO NOTHING`,
    [[...permission.defaults, ...FULL_ACCESS_ROLES], permission.code]
  )
}

async function migrateDayOffs(db) {
  await db.query(`
    INSERT INTO vacation_types (code, name, organization_id)
    SELECT 'day_off', 'Отгул', o.id FROM organizations o
    ON CONFLICT (code, organization_id) DO NOTHING
  `)
  await db.query(`
    CREATE TABLE IF NOT EXISTS leave_adjustments (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      kind VARCHAR(20) NOT NULL CHECK (kind IN ('vacation', 'day_off')),
      year INTEGER,
      days INTEGER NOT NULL CHECK (days <> 0),
      comment TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `)
  await db.query('CREATE INDEX IF NOT EXISTS idx_leave_adjustments_user ON leave_adjustments (user_id, organization_id, kind)')
  console.log('  ✓ day_off type + leave_adjustments')
}

async function migrateVacationTypeRules(db) {
  const applied = (await db.query("SELECT value FROM system_settings WHERE key = 'vacation_type_rules_version'")).rows[0]?.value
  if (applied === '1') return
  const NON_BALANCE = ['educational', 'maternity', 'child_care', 'unpaid', 'veteran']
  const balances = await db.query(
    `UPDATE vacation_balances vb
     SET used_days = GREATEST(0, vb.used_days - x.used), reserved_days = GREATEST(0, vb.reserved_days - x.reserved), updated_at = NOW()
     FROM (
       SELECT vr.user_id, vr.organization_id, EXTRACT(YEAR FROM vr.start_date)::int AS year,
         COALESCE(SUM(vr.duration) FILTER (WHERE rs.code = 'approved'), 0)::int AS used,
         COALESCE(SUM(vr.duration) FILTER (WHERE rs.code = 'on_approval'), 0)::int AS reserved
       FROM vacation_requests vr
       JOIN vacation_types vt ON vt.id = vr.vacation_type_id
       JOIN request_statuses rs ON rs.id = vr.status_id
       WHERE vt.code = ANY($1) AND rs.code IN ('approved', 'on_approval')
       GROUP BY 1, 2, 3
     ) x
     WHERE vb.user_id = x.user_id AND vb.organization_id IS NOT DISTINCT FROM x.organization_id AND vb.year = x.year`,
    [NON_BALANCE]
  )
  const covered = `EXISTS (SELECT 1 FROM vacation_requests vr JOIN request_statuses rs ON rs.id = vr.status_id
    WHERE vr.user_id = te.employee_id AND rs.code IN ('approved', 'on_approval') AND te.date BETWEEN vr.start_date AND vr.end_date)`
  await db.query(`UPDATE timesheet_entries te SET code = 'ОД' WHERE te.code = 'ДО' AND NOT ${covered}`)
  await db.query(`UPDATE timesheet_entries te SET code = 'ДО' WHERE te.code = 'ОС' AND NOT ${covered}`)
  const entries = await db.query(
    `UPDATE timesheet_entries te SET code = CASE vt.code
       WHEN 'additional' THEN 'ОД' WHEN 'educational' THEN 'У' WHEN 'maternity' THEN 'Р' WHEN 'child_care' THEN 'ОЖ'
       WHEN 'unpaid' THEN 'ДО' WHEN 'veteran' THEN 'ОЗ' ELSE 'ОТ' END
     FROM vacation_requests vr
     JOIN request_statuses rs ON rs.id = vr.status_id AND rs.code IN ('approved', 'on_approval')
     JOIN vacation_types vt ON vt.id = vr.vacation_type_id AND vt.code <> 'day_off'
     WHERE vr.user_id = te.employee_id AND te.date BETWEEN vr.start_date AND vr.end_date AND te.code IN ('ОТ', 'ОС', 'ДО')`
  )
  await db.query(
    `INSERT INTO system_settings (key, value, description) VALUES ('vacation_type_rules_version', '1', 'Правила видов отпусков')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
  )
  console.log(`  ✓ vacation type rules: ${balances.rowCount} balances fixed, ${entries.rowCount} timesheet entries recoded`)
}

async function migrateTimesheetCodes(db) {
  await db.query(`
    WITH migration AS (
      INSERT INTO system_settings (key, value, description)
      VALUES ('timesheet_codes_v2', 'true', 'Переход на классификатор кодов табеля')
      ON CONFLICT (key) DO NOTHING
      RETURNING key
    )
    UPDATE timesheet_entries
    SET code = CASE
        WHEN code IN ('ОТ', 'ОД') THEN 'О'
        WHEN code = 'У' THEN 'ОУ'
        WHEN code = 'Р' THEN 'Б'
        WHEN code = 'ОЖ' THEN 'Р'
        ELSE code
      END, is_automatic = true
    WHERE code IN ('ОТ', 'ОД', 'У', 'Р', 'ОЖ')
      AND EXISTS (SELECT 1 FROM migration)
  `)
}

async function migrateVacationSettings(db) {
  console.log('Checking vacation_settings table...')
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS vacation_settings (
        organization_id INTEGER PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
        allow_over_balance BOOLEAN NOT NULL DEFAULT false,
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
      )
    `)
    console.log('  ✓ vacation_settings ready')
  } catch (e) {
    console.log('  - vacation_settings:', e.message)
  }
}

async function migrateTimesheetStaffNumbers(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS timesheet_staff_numbers (
      organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      staff_number VARCHAR(64) NOT NULL,
      PRIMARY KEY (organization_id, staff_number)
    );
    CREATE INDEX IF NOT EXISTS timesheet_staff_numbers_user ON timesheet_staff_numbers (organization_id, user_id);
    DO $migration$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'timesheet_entries'::regclass AND attname = 'staff_number' AND NOT attisdropped) THEN
        ALTER TABLE timesheet_entries ADD COLUMN staff_number VARCHAR(64);
        ALTER TABLE timesheet_days ADD COLUMN staff_rows JSONB NOT NULL DEFAULT '[]';
        INSERT INTO timesheet_staff_numbers (organization_id, user_id, staff_number)
        SELECT organization_id, user_id, staff_number FROM timesheet_employee_settings WHERE staff_number IS NOT NULL
        ON CONFLICT DO NOTHING;
        UPDATE timesheet_entries te SET staff_number = s.staff_number
        FROM timesheet_employee_settings s
        WHERE s.organization_id = te.organization_id AND s.user_id = te.employee_id AND s.staff_number IS NOT NULL;
        UPDATE timesheet_days td SET staff_rows = (
          SELECT COALESCE(jsonb_agg(jsonb_build_object('employee_id', person.id, 'staff_number', s.staff_number)), '[]')
          FROM unnest(td.employee_ids) person(id)
          LEFT JOIN timesheet_employee_settings s ON s.user_id = person.id AND s.organization_id = t.organization_id
        )
        FROM timesheets t WHERE td.timesheet_id = t.id AND cardinality(td.employee_ids) > 0;
        ALTER TABLE timesheet_entries DROP CONSTRAINT IF EXISTS timesheet_entries_timesheet_id_employee_id_date_key;
        CREATE UNIQUE INDEX timesheet_entries_staff_row_key
          ON timesheet_entries (timesheet_id, employee_id, date, staff_number) NULLS NOT DISTINCT;
      END IF;
    END $migration$;
  `)
}

async function migrateTimesheetFeatures(db) {
  await db.query(`
    ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS number VARCHAR(64);
    ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS document_date DATE DEFAULT CURRENT_DATE;
    ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS kind VARCHAR(16) NOT NULL DEFAULT 'original' CHECK (kind IN ('original', 'correction'));
    ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS period VARCHAR(16) NOT NULL DEFAULT 'month' CHECK (period IN ('half', 'month'));
    ALTER TABLE timesheets DROP CONSTRAINT IF EXISTS timesheets_department_id_year_month_key;
    CREATE UNIQUE INDEX IF NOT EXISTS timesheets_version_key ON timesheets (department_id, year, month, version);
    CREATE TABLE IF NOT EXISTS timesheet_employee_settings (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      staff_number VARCHAR(64),
      hourly BOOLEAN NOT NULL DEFAULT false,
      PRIMARY KEY (user_id, organization_id),
      UNIQUE (organization_id, staff_number)
    );
    CREATE TABLE IF NOT EXISTS timesheet_managers (
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      PRIMARY KEY (department_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS timesheet_delegations (
      id SERIAL PRIMARY KEY,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      CHECK (start_date <= end_date)
    );
    CREATE INDEX IF NOT EXISTS timesheet_delegations_employee ON timesheet_delegations(employee_id, department_id);
    CREATE INDEX IF NOT EXISTS timesheet_delegations_department ON timesheet_delegations(department_id, end_date);
    CREATE TABLE IF NOT EXISTS timesheet_audit (
      id BIGSERIAL PRIMARY KEY,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      timesheet_id INTEGER REFERENCES timesheets(id) ON DELETE CASCADE,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      data JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS timesheet_audit_department ON timesheet_audit(department_id, id DESC);
    CREATE TABLE IF NOT EXISTS timesheet_reminder_deliveries (
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date DATE NOT NULL,
      PRIMARY KEY (department_id, user_id, date)
    );
    INSERT INTO system_settings (key, value, description) VALUES
      ('timesheet_reminder_enabled', 'false', 'Почтовые напоминания о незаполненном табеле'),
      ('timesheet_reminder_time', '09:00', 'Время напоминания о табеле по времени сервера')
    ON CONFLICT (key) DO NOTHING;
    CREATE OR REPLACE FUNCTION audit_timesheet_entry() RETURNS TRIGGER AS $fn$
    BEGIN
      IF TG_OP = 'INSERT' OR NEW.code IS DISTINCT FROM OLD.code OR NEW.minutes IS DISTINCT FROM OLD.minutes THEN
        INSERT INTO timesheet_audit (department_id, timesheet_id, actor_id, action, data)
        SELECT t.department_id, t.id, NULLIF(current_setting('app.timesheet_actor', true), '')::integer,
          'Отметка', jsonb_build_object('employee_id', NEW.employee_id, 'date', NEW.date, 'staff_number', NEW.staff_number,
            'before', CASE WHEN TG_OP = 'UPDATE' THEN jsonb_build_object('code', OLD.code, 'minutes', OLD.minutes) ELSE NULL END,
            'after', jsonb_build_object('code', NEW.code, 'minutes', NEW.minutes))
        FROM timesheets t WHERE t.id = NEW.timesheet_id;
      END IF;
      RETURN NEW;
    END;
    $fn$ LANGUAGE plpgsql;
    CREATE OR REPLACE FUNCTION audit_timesheet_document() RETURNS TRIGGER AS $fn$
    BEGIN
      IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO timesheet_audit (department_id, timesheet_id, actor_id, action, data)
        VALUES (NEW.department_id, NEW.id, COALESCE(NEW.updated_by, NEW.created_by),
          CASE WHEN TG_OP = 'INSERT' THEN 'Создание табеля' ELSE 'Статус месяца' END,
          jsonb_build_object('before', CASE WHEN TG_OP = 'UPDATE' THEN OLD.status ELSE NULL END, 'after', NEW.status));
      END IF;
      RETURN NEW;
    END;
    $fn$ LANGUAGE plpgsql;
    DROP TRIGGER IF EXISTS timesheet_document_audit ON timesheets;
    CREATE TRIGGER timesheet_document_audit AFTER INSERT OR UPDATE ON timesheets
      FOR EACH ROW EXECUTE FUNCTION audit_timesheet_document();
    CREATE OR REPLACE FUNCTION audit_timesheet_substitution() RETURNS TRIGGER AS $fn$
    DECLARE
      substitution vacation_substitutions%ROWTYPE;
    BEGIN
      IF TG_OP = 'INSERT' THEN substitution := NEW; ELSE substitution := OLD; END IF;
      INSERT INTO timesheet_audit (department_id, actor_id, action, data)
      SELECT d.id, CASE WHEN TG_OP = 'INSERT' THEN substitution.assigned_by ELSE NULL END,
        CASE WHEN TG_OP = 'INSERT' THEN 'Назначение замещения' ELSE 'Отмена замещения' END,
        jsonb_build_object('employee_id', substitution.substitute_user_id,
          'reason', CONCAT_WS(' ', owner.last_name, owner.first_name, owner.middle_name) || ': ' || vr.start_date || ' — ' || vr.end_date)
      FROM vacation_requests vr JOIN users owner ON owner.id = vr.user_id
      JOIN departments d ON d.organization_id = vr.organization_id AND (d.manager_id = vr.user_id
        OR EXISTS (SELECT 1 FROM timesheet_managers tm WHERE tm.department_id = d.id AND tm.user_id = vr.user_id))
      WHERE vr.id = substitution.vacation_request_id;
      RETURN NULL;
    END;
    $fn$ LANGUAGE plpgsql;
    DROP TRIGGER IF EXISTS timesheet_substitution_audit ON vacation_substitutions;
    CREATE TRIGGER timesheet_substitution_audit AFTER INSERT OR DELETE ON vacation_substitutions
      FOR EACH ROW EXECUTE FUNCTION audit_timesheet_substitution();
    DROP TRIGGER IF EXISTS timesheet_entry_audit ON timesheet_entries;
    CREATE TRIGGER timesheet_entry_audit AFTER INSERT OR UPDATE ON timesheet_entries
      FOR EACH ROW EXECUTE FUNCTION audit_timesheet_entry();
  `)
}

export async function migrateDeployment(db) {
  await db.query(`
      CREATE TABLE IF NOT EXISTS deployment_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        settings JSONB NOT NULL DEFAULT '{"enabled":false,"frontend_url":"","backend_health_url":"","health_timeout_seconds":180}',
        heartbeat_at TIMESTAMPTZ,
        observed JSONB NOT NULL DEFAULT '{}',
        catalog_error TEXT,
        host_error TEXT
      );
      ALTER TABLE deployment_state ADD COLUMN IF NOT EXISTS catalog_checked_at TIMESTAMPTZ;
      ALTER TABLE deployment_state ADD COLUMN IF NOT EXISTS catalog_source TEXT;
      ALTER TABLE deployment_state ADD COLUMN IF NOT EXISTS catalog_refresh_requested BOOLEAN NOT NULL DEFAULT false;
      INSERT INTO deployment_state (id) VALUES (1) ON CONFLICT DO NOTHING;
      CREATE TABLE IF NOT EXISTS deployment_releases (
        version TEXT PRIMARY KEY,
        manifest JSONB NOT NULL,
        available BOOLEAN NOT NULL DEFAULT true,
        published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS deployment_jobs (
        id UUID PRIMARY KEY,
        release JSONB NOT NULL,
        settings JSONB NOT NULL,
        initiated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'recovery_required', 'completed', 'failed')),
        stage TEXT NOT NULL DEFAULT 'queued',
        events JSONB NOT NULL DEFAULT '[]',
        before_state JSONB NOT NULL DEFAULT '{}',
        after_state JSONB NOT NULL DEFAULT '{}',
        backup TEXT,
        resolution_requested BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        started_at TIMESTAMPTZ,
        finished_at TIMESTAMPTZ
      );
      CREATE UNIQUE INDEX IF NOT EXISTS deployment_one_active ON deployment_jobs ((true))
        WHERE status IN ('queued', 'running', 'recovery_required');
    `)
}

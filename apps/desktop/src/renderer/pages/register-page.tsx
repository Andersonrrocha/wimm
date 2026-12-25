import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { RegistrationInfoResponse } from '@wimm/shared'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import type { AxiosError } from 'axios'
import { useAuth } from '../context/auth-context'
import { AuthBrand } from '../components/auth-brand'
import { RegisterForm } from '../components/register-form'
import { apiClient } from '../lib/api-client'
import {
  authCardClassName,
  authScreenClassName,
} from '../lib/auth-screen-classes'

/** Server codes with a translated message; anything else is shown as sent. */
const KNOWN_ERRORS: Record<string, string> = {
  INVITE_INVALID: 'auth.inviteInvalid',
  INVITE_REQUIRED: 'auth.inviteInvalid',
  REGISTRATION_DISABLED: 'auth.registrationClosed',
}

function registerErrorMessage(
  err: unknown,
  fallback: string,
  t: (key: string) => string,
): string {
  if (err && typeof err === 'object' && 'isAxiosError' in err) {
    const ax = err as AxiosError<{ message?: string | string[] }>
    const m = ax.response?.data?.message
    if (Array.isArray(m)) return m.join(' ')
    if (typeof m === 'string') return KNOWN_ERRORS[m] ? t(KNOWN_ERRORS[m]) : m
  }
  if (err instanceof Error) return err.message
  return fallback
}

export function RegisterPage(): JSX.Element {
  const { t } = useTranslation()
  const { register, mode } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const registration = useQuery({
    queryKey: ['registration-mode'],
    queryFn: async () =>
      (await apiClient.get<RegistrationInfoResponse>('/auth/registration')).data,
    enabled: mode?.mode === 'hosted',
    staleTime: 60_000,
    retry: false,
  })
  // Older servers lack the route: fall back to the plain form.
  const registrationMode = registration.data?.mode ?? 'open'

  // Same reasoning as login-page.tsx: local mode has no accounts and no
  // `/auth/register` route, so this form can never succeed there. Redirect
  // home instead of leaving it reachable as a dead end.
  if (mode?.mode === 'local') {
    return <Navigate to="/" replace />
  }

  const handleSubmit = async (input: {
    username: string
    email: string
    password: string
    rememberMe: boolean
    inviteCode?: string
  }): Promise<void> => {
    setError(null)
    setLoading(true)
    try {
      const { rememberMe, ...body } = input
      await register(body, rememberMe)
      navigate('/')
    } catch (e) {
      setError(registerErrorMessage(e, t('auth.registerFailed'), t))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={authScreenClassName}>
      <div data-glass className={authCardClassName}>
        <AuthBrand />
        <h1 className="text-center text-wm-lg font-medium text-fg">
          {t('auth.createYourAccount')}
        </h1>
        <p className="mb-2 text-center text-wm-sm text-fg-muted">
          {t('auth.registerSubtitle')}
        </p>
        {registrationMode === 'closed' ? (
          <p className="m-0 text-center text-wm-sm text-fg-muted">
            {t('auth.registrationClosed')}
          </p>
        ) : (
          <RegisterForm
            onSubmit={handleSubmit}
            loading={loading || registration.isLoading}
            submitLabel={t('auth.createAccount')}
            inviteRequired={registrationMode === 'invite'}
          />
        )}
        {error && (
          <p className="m-0 text-center text-wm-sm text-negative">{error}</p>
        )}
        <p className="mt-1.5 text-center text-wm-sm text-fg-muted">
          {t('auth.hasAccount')}{' '}
          <Link to="/login" className="wm-link">
            {t('auth.signIn')}
          </Link>
        </p>
      </div>
    </div>
  )
}

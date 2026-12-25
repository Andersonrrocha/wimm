import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './button'
import { Modal } from './modal'

interface Question {
  title: string
  /** What is about to change, so nobody confirms the wrong row. */
  subject?: string
  body: string
  confirmLabel: string
  onConfirm: () => void
}

/** Asks before something that cannot be undone. Render `dialog` once in the page. */
export function useConfirm(): { ask: (question: Question) => void; dialog: ReactNode } {
  const { t } = useTranslation()
  const [question, setQuestion] = useState<Question | null>(null)
  const close = (): void => setQuestion(null)

  const dialog = question ? (
    <Modal open onClose={close} title={question.title} maxWidth={420}>
      {question.subject ? (
        <p className="mb-1.5 text-wm-lg font-semibold text-fg">{question.subject}</p>
      ) : null}
      <p className="text-wm-sm text-fg-muted">{question.body}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={close}>{t('common.cancel')}</Button>
        <Button
          variant="danger"
          onClick={() => {
            question.onConfirm()
            close()
          }}
        >
          {question.confirmLabel}
        </Button>
      </div>
    </Modal>
  ) : null

  return { ask: setQuestion, dialog }
}

import { useEffect, useId, useRef, useState } from 'react'
import { Download, FileText, X } from 'lucide-react'
import { ApiError, apiBlob, apiRequest } from './api'

type DumpStatus = { available: false } | {
  available: true
  filename: string
  amount_minor: number
  currency: string
  checkout_mode: "test" | "live" | null
  payment_methods: PaymentMethod[]
  pending_checkout_url: string | null
  pending_amount_minor: number | null
}

type PaymentMethod = 'upi' | 'debit_card'

const isMissingDump = (reason: unknown) => reason instanceof ApiError && reason.status === 404

const formatPrice = (amount: number, currency: string) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount / 100)

async function downloadPdf(path: string, filename: string, signal?: AbortSignal) {
  const blob = await apiBlob(`${path}/download`, { signal })
  if (signal?.aborted) return
  savePdf(blob, filename)
}

function savePdf(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export function GuestDumpDownload({ token }: { token: string }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const download = async () => {
    setBusy(true)
    setMessage('')
    try {
      const blob = await apiBlob('/api/v1/public/purchased-dump/download', {
        headers: { Authorization: `Bearer ${token}` },
      })
      savePdf(blob, 'clogo-exam-dump.pdf')
      setMessage('Your PDF download has started.')
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'Could not download your PDF.')
    } finally {
      setBusy(false)
    }
  }
  return <main className="public-main">
    <h1>Your exam PDF</h1>
    <button type="button" className="button primary" disabled={busy} onClick={() => void download()}>
      <Download size={16}/> {busy ? 'Downloading…' : 'Download PDF'}
    </button>
    {message && <p role="status">{message}</p>}
  </main>
}

function DumpCheckoutDialog({ status, paymentMethod, busy, online, error, notice, email, onEmailChange, onMethodChange, onClose, onPay, onCheck }: {
  status: Extract<DumpStatus, { available: true }>
  paymentMethod: PaymentMethod | undefined
  busy: boolean
  online: boolean
  error: string
  notice: string
  email?: string
  onEmailChange: (email: string) => void
  onMethodChange: (method: PaymentMethod) => void
  onClose: () => void
  onPay: () => void
  onCheck: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const hasCheckout = !!status.pending_checkout_url
  const availableMethods = status.payment_methods ?? []
  const canPay = hasCheckout || (!!paymentMethod && !!status.checkout_mode)
  const price = formatPrice(status.pending_amount_minor ?? status.amount_minor, status.currency)

  return <dialog ref={dialog} className="mock-dump-checkout" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <header className="mock-dump-checkout-header">
      <div><h2 id={titleId}>Buy exam dump</h2><p id={descriptionId}>{email === undefined
        ? 'Pay once and download again anytime.'
        : 'Your PDF downloads after payment. We’ll also email you a download link.'}</p></div>
      <button type="button" className="mock-dump-close" aria-label="Close checkout" disabled={busy} onClick={onClose}><X size={19}/></button>
    </header>
    <div className="mock-dump-checkout-summary">
      <FileText size={22} aria-hidden="true"/>
      <div><strong>{status.filename}</strong><small>PDF download</small></div>
      <strong className="mock-dump-price">{price}</strong>
    </div>
    <form onSubmit={event => { event.preventDefault(); if (canPay && online && !busy) onPay() }}>
    {email !== undefined && !hasCheckout && status.checkout_mode && <label className="mock-dump-email">
      Email for your PDF
      <input type="email" autoComplete="email" name="email" maxLength={254} value={email} required disabled={busy}
        onChange={event => onEmailChange(event.target.value)}/>
    </label>}
    {status.checkout_mode === 'test' && <p>Razorpay test mode. No real money will be charged.</p>}
    {hasCheckout ? <p>Already paid? Check your payment status to unlock the PDF.</p> : availableMethods.length > 0
      ? <fieldset className="mock-dump-methods" disabled={busy}>
        <legend>Payment method</legend>
        {availableMethods.map(method => <label key={method}>
          <input type="radio" name={titleId} checked={paymentMethod === method} onChange={() => onMethodChange(method)}/>
          {method === 'upi' ? 'UPI' : 'Debit card'}
        </label>)}
      </fieldset>
      : <p>Checkout is currently unavailable.</p>}
    {error && <p className="mock-dump-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <footer className="mock-dump-checkout-actions">
      {hasCheckout && <button type="button" className="button subtle-button" disabled={busy || !online} onClick={onCheck}>Check payment</button>}
      <button type="submit" className="button primary" disabled={busy || !online || !canPay}>
        {busy ? 'Please wait…' : hasCheckout ? 'Resume checkout' : `Pay ${price}`}
      </button>
    </footer>
    </form>
  </dialog>
}

export default function ExamDumpAction({ examId, guest = false, online, premiumActive, returning, onReturnHandled }: {
  examId: string
  guest?: boolean
  online: boolean
  premiumActive?: boolean
  returning: boolean
  onReturnHandled: () => void
}) {
  const path = `/api/v1${guest ? '/public' : ''}/exams/${encodeURIComponent(examId)}/dump`
  const [status, setStatus] = useState<DumpStatus | null>(null)
  const [showPurchase, setShowPurchase] = useState(false)
  const [working, setWorking] = useState(false)
  const [settling, setSettling] = useState(returning)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi')
  const [email, setEmail] = useState('')
  const availableMethods = status?.available ? status.payment_methods ?? [] : []
  const selectedMethod = availableMethods.includes(paymentMethod) ? paymentMethod : availableMethods[0]
  const resumed = useRef(false)
  const lastConfirmationCheck = useRef(0)

  useEffect(() => {
    if (!online) return
    const controller = new AbortController()
    let timer: number | undefined
    let inFlight = false
    const deadline = Date.now() + 60_000
    const refresh = async () => {
      if (inFlight || controller.signal.aborted) return
      window.clearTimeout(timer)
      inFlight = true
      const awaitingReturn = returning && !resumed.current
      try {
        let next = await apiRequest<DumpStatus>(path, { signal: controller.signal }).catch(reason => {
          if (isMissingDump(reason)) return { available: false } as const
          throw reason
        })
        if (awaitingReturn && Date.now() - lastConfirmationCheck.current >= 10_000 &&
          next.available && next.amount_minor > 0 && !controller.signal.aborted) {
          lastConfirmationCheck.current = Date.now()
          setStatus(next)
          next = await apiRequest<DumpStatus>(`${path}/confirm`, { method: 'POST', signal: controller.signal })
        }
        if (controller.signal.aborted) return
        setStatus(next)
        if (next.available && next.amount_minor === 0) {
          setShowPurchase(false)
          setNotice('')
        }
        if (!next.available) {
          setError('')
          setShowPurchase(false)
          if (awaitingReturn) {
            resumed.current = true
            setSettling(false)
            onReturnHandled()
          }
        } else if (awaitingReturn && next.amount_minor === 0) {
          resumed.current = true
          setSettling(false)
          try {
            await downloadPdf(path, next.filename, controller.signal)
            if (!controller.signal.aborted) setError('')
          } finally {
            if (!controller.signal.aborted) onReturnHandled()
          }
        }
      } catch (reason) {
        if (!controller.signal.aborted) {
          if (isMissingDump(reason)) {
            setStatus({ available: false })
            setError('')
          } else {
            setError(reason instanceof Error ? reason.message : 'Could not load the dump.')
          }
        }
      } finally {
        inFlight = false
        if (!controller.signal.aborted) {
          const stillWaiting = returning && !resumed.current && Date.now() < deadline
          if (!stillWaiting && awaitingReturn && !resumed.current) {
            resumed.current = true
            setSettling(false)
            setNotice('Payment confirmation is still pending. Open Dumps again to check your access.')
            onReturnHandled()
          }
          timer = window.setTimeout(refresh, stillWaiting ? 2000 : 15000)
        }
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('cloudpath:content-updated', refresh)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('cloudpath:content-updated', refresh)
    }
  }, [online, path, premiumActive, returning, onReturnHandled])

  const openDump = async () => {
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const next = await apiRequest<DumpStatus>(path)
      setStatus(next)
      if (next.available && next.amount_minor === 0) await downloadPdf(path, next.filename)
      else if (next.available) setShowPurchase(true)
    } catch (reason) {
      if (isMissingDump(reason)) setStatus({ available: false })
      else setError(reason instanceof Error ? reason.message : 'Could not download the PDF.')
    } finally {
      setWorking(false)
    }
  }

  const checkPayment = async () => {
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const next = await apiRequest<DumpStatus>(`${path}/confirm`, { method: 'POST' })
      setStatus(next)
      if (next.available && next.amount_minor === 0) {
        setShowPurchase(false)
        await downloadPdf(path, next.filename)
      } else if (next.available) {
        setNotice(next.pending_checkout_url ? 'Payment has not been confirmed yet.' : 'No payment was confirmed for this dump.')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not check your payment.')
    } finally {
      setWorking(false)
    }
  }

  const startCheckout = async () => {
    if (!status?.available || !status.amount_minor) return
    if (guest && status.pending_checkout_url) {
      window.location.assign(status.pending_checkout_url)
      return
    }
    if (!selectedMethod) return
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const result = await apiRequest<{ checkout_url: string } | { access_granted: true }>(`${path}/checkout`, {
        method: 'POST',
        body: JSON.stringify({ payment_method: selectedMethod, amount_minor: status.amount_minor, ...(guest ? { email: email.trim() } : {}) }),
      })
      if ('access_granted' in result) {
        setShowPurchase(false)
        await openDump()
      } else {
        window.location.assign(result.checkout_url)
      }
    } catch (reason) {
      if (isMissingDump(reason)) setStatus({ available: false })
      else if (reason instanceof ApiError && reason.status === 409) {
        // The purchase may have been confirmed while the dialog was open.
        try {
          const next = await apiRequest<DumpStatus>(path)
          setStatus(next)
          if (next.available && next.amount_minor === 0) {
            setShowPurchase(false)
            await downloadPdf(path, next.filename)
          } else setError(reason.message)
        } catch (refreshError) {
          setError(refreshError instanceof Error ? refreshError.message : reason.message)
        }
      } else setError(reason instanceof Error ? reason.message : 'Could not start checkout.')
      setWorking(false)
    }
  }

  const purchaseDialogOpen = showPurchase && status?.available && status.amount_minor > 0
  return <div className="mock-dump-action">
    <button type="button" className="button subtle-button" onClick={() => void openDump()}
      disabled={working || settling || !online || status?.available !== true}
      aria-haspopup={status?.available && status.amount_minor > 0 ? 'dialog' : undefined}>
      {status?.available === false ? 'Dumps not available' : status?.available
        ? <><Download size={16}/> Exam Dumps</>
        : 'Checking dumps…'}
    </button>
    {settling && online && <p role="status">Confirming payment…</p>}
    {purchaseDialogOpen && status?.available && <DumpCheckoutDialog
      status={status} paymentMethod={selectedMethod} busy={working} online={online} error={error} notice={notice}
      email={guest ? email : undefined} onEmailChange={setEmail}
      onMethodChange={setPaymentMethod} onClose={() => setShowPurchase(false)}
      onPay={() => void startCheckout()} onCheck={() => void checkPayment()}
    />}
    {!purchaseDialogOpen && error && <p role="alert">{error}</p>}
    {!purchaseDialogOpen && notice && <p role="status">{notice}</p>}
  </div>
}

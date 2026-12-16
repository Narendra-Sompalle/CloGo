import { useEffect, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'
import { api, ApiError } from './api'
import { blankDumpPricing, DumpPricingFields, dumpPricingFromSettings, parseDumpPricing, type DumpSettings } from './dumpPricing'

export type ExamDumpEditorHandle = {
  previewChanges: () => { settings: DumpSettings; replacement: File | null } | null
}

export default function AdminExamDumpEditor({ credentialId, onSaved, editorRef }: {
  credentialId: string
  onSaved: () => void
  editorRef: Ref<ExamDumpEditorHandle>
}) {
  const [current, setCurrent] = useState<DumpSettings | null>(null)
  const [pricing, setPricing] = useState(blankDumpPricing)
  const [replacement, setReplacement] = useState<File | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadFailed(false)
    setError('')
    void api.certificateDump(credentialId, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setCurrent(result)
      setPricing(dumpPricingFromSettings(result))
    }).catch(reason => {
      if (controller.signal.aborted) return
      setLoadFailed(true)
      if (reason instanceof ApiError && reason.status === 404 && reason.message === 'Not Found') {
        setError('This backend version does not support Manage dumps. Update the backend and try again.')
      } else {
        setError(reason instanceof Error ? reason.message : 'Could not load the dump settings.')
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [credentialId, reload])

  function prepareSettings(): DumpSettings {
    const filename = replacement?.name ?? current?.filename
    if (!filename) throw new Error('Choose a PDF to publish the first dump.')
    if (replacement && !replacement.name.toLowerCase().endsWith('.pdf')) throw new Error('Choose a PDF file.')
    return { filename, ...parseDumpPricing(pricing) }
  }

  useImperativeHandle(editorRef, () => ({
    previewChanges() {
      if (saving) throw new Error('Wait for the dump settings to finish saving, then preview again.')
      const savedPricing = dumpPricingFromSettings(current)
      if (!replacement && pricing.access === savedPricing.access
        && pricing.freePrice === savedPricing.freePrice && pricing.premiumPrice === savedPricing.premiumPrice) return null
      return { settings: prepareSettings(), replacement }
    },
  }))

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (loading || loadFailed || saving) return
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const { free_price_minor, premium_price_minor } = prepareSettings()
      const result = await api.saveCertificateDump(credentialId, { free_price_minor, premium_price_minor }, replacement)
      setCurrent(result)
      setPricing(dumpPricingFromSettings(result))
      setReplacement(null)
      if (fileInput.current) fileInput.current.value = ''
      setSaved(true)
      onSaved()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the dump.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p role="status">Loading dump settings…</p>
  if (loadFailed) return <div className="admin-alert error" role="alert">
    <p>{error}</p>
    <button type="button" onClick={() => setReload(value => value + 1)}>Try again</button>
  </div>

  return <form className="admin-form" onSubmit={save}>
    <p>{current ? <>Current PDF: <strong>{current.filename}</strong></> : 'Dumps not available for this certification.'}</p>
    <label>{current ? 'Replace PDF (optional)' : 'Upload PDF'}
      <input ref={fileInput} type="file" accept="application/pdf,.pdf" required={!current} disabled={saving}
        onChange={event => { setReplacement(event.target.files?.[0] ?? null); setSaved(false) }}/>
      {current && <small>Leave this empty to keep the current PDF and update access or pricing.</small>}
    </label>
    <DumpPricingFields value={pricing} onChange={value => { setPricing(value); setSaved(false) }} disabled={saving}/>
    <small>Save the dump here, or include these changes in the certificate preview below.</small>
    {error && <div className="admin-alert error" role="alert">{error}</div>}
    {saved && <div className="admin-alert success" role="status">Dump settings saved.</div>}
    <button className="admin-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : current ? 'Save dump settings' : 'Publish dump'}</button>
  </form>
}

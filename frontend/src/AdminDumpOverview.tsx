import { useEffect, useState } from 'react'
import { api } from './api'
import type { DumpSettings } from './dumpPricing'

const priceInRupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })

export default function AdminDumpOverview({ credentialId, staged }: {
  credentialId: string
  staged?: { filename: string; settings: DumpSettings | null }
}) {
  const [saved, setSaved] = useState<DumpSettings | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)

  const hasStagedDump = !!staged
  useEffect(() => {
    if (hasStagedDump || !credentialId) return
    const controller = new AbortController()
    void api.certificateDump(credentialId, controller.signal).then(settings => {
      if (!controller.signal.aborted) setSaved(settings)
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [credentialId, hasStagedDump])

  const settings = staged ? staged.settings : saved
  const filename = staged?.filename ?? settings?.filename
  const accessLabel = settings?.premium_price_minor ? 'Paid for both plans'
    : settings?.free_price_minor ? 'Included with Premium' : 'Free for everyone'

  return <section className="public-preview-quiz" aria-label="Dump overview">
    <h3>Dump overview</h3>
    {filename && <p><strong>PDF:</strong> {filename}</p>}
    {settings ? <>
      <p>{accessLabel}</p>
      <dl className="dump-plan-prices">
        <div><dt>Free plan</dt><dd>{settings.free_price_minor ? priceInRupees.format(settings.free_price_minor / 100) : 'Free download'}</dd></div>
        <div><dt>Premium plan</dt><dd>{settings.premium_price_minor ? priceInRupees.format(settings.premium_price_minor / 100) : settings.free_price_minor ? 'Included' : 'Free download'}</dd></div>
      </dl>
    </> : staged ? <p>Select access and enter prices to see what each plan will pay.</p>
      : failed ? <p>Could not load saved dump settings.</p>
      : credentialId && saved === undefined ? <p>Loading dump settings…</p>
      : <p>Dumps not available.</p>}
  </section>
}

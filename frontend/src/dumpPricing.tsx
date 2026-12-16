export type DumpPricing = { free_price_minor: number; premium_price_minor: number }
export type DumpSettings = DumpPricing & { filename: string }

type PricingForm = {
  access: '' | 'free' | 'included' | 'paid'
  freePrice: string
  premiumPrice: string
}

export const blankDumpPricing: PricingForm = { access: '', freePrice: '', premiumPrice: '' }

export function dumpPricingFromSettings(settings: DumpSettings | null): PricingForm {
  if (!settings) return blankDumpPricing
  const { free_price_minor: free, premium_price_minor: premium } = settings
  return {
    access: premium > 0 ? 'paid' : free > 0 ? 'included' : 'free',
    freePrice: free ? (free / 100).toFixed(2) : '',
    premiumPrice: premium ? (premium / 100).toFixed(2) : '',
  }
}

export function parseDumpPricing({ access, freePrice, premiumPrice }: PricingForm): DumpPricing {
  if (!access) throw new Error('Choose who can download the dump.')
  const toMinor = (value: string) => /^\d+(\.\d{1,2})?$/.test(value.trim())
    ? Math.round(Number(value) * 100) : 0
  const free = access === 'free' ? 0 : toMinor(freePrice)
  const premium = access === 'paid' ? toMinor(premiumPrice) : 0
  if (access !== 'free' && (free <= 0 || free > 100_000_000)) {
    throw new Error('Enter a Free plan price between ₹0.01 and ₹10,00,000, with up to two decimal places.')
  }
  if (access === 'paid' && (premium <= 0 || premium >= free)) {
    throw new Error('Enter a positive Premium price below the Free plan price, with up to two decimal places.')
  }
  return { free_price_minor: free, premium_price_minor: premium }
}

export function DumpPricingFields({ value, onChange, disabled }: {
  value: PricingForm
  onChange: (next: PricingForm) => void
  disabled: boolean
}) {
  return <div className="single-cert-grid">
    <label>Access<select value={value.access} disabled={disabled} onChange={event => onChange({ ...value, access: event.target.value as PricingForm['access'] })}>
      <option value="" disabled>Select access</option>
      <option value="free">Free for everyone</option>
      <option value="included">Included with Premium</option>
      <option value="paid">Paid for both plans</option>
    </select></label>
    {value.access && value.access !== 'free' && <label>One-time price for Free learners (₹)
      <input type="number" min="0.01" max="1000000" step="0.01" value={value.freePrice} disabled={disabled} onChange={event => onChange({ ...value, freePrice: event.target.value })}/>
    </label>}
    {value.access === 'paid' && <label>Premium price (₹)
      <input type="number" min="0.01" max="1000000" step="0.01" value={value.premiumPrice} disabled={disabled} onChange={event => onChange({ ...value, premiumPrice: event.target.value })}/>
      <small>Set a lower price than the Free plan price.</small>
    </label>}
  </div>
}

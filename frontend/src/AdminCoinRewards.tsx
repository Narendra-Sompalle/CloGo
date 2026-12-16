import { useEffect, useState, type FormEvent } from 'react'
import { Archive, Download, Gift, History, Plus, RefreshCw, Save, Ticket, Upload } from 'lucide-react'
import { ApiError } from './api'
import { coinApi, VOUCHER_PAGE_SIZE, type AdminLevelReward, type AdminVoucher } from './coinApi'
import './coins.css'

type Tab = 'inventory' | 'history'
type VoucherFile = { file: File; count?: number; error?: string }
const fmt = (value: string | null) => value ? `${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(value))} UTC` : '—'
const voucherCount = (count: number) => `${count} ${count === 1 ? 'voucher' : 'vouchers'}`
const voucherField = (field: string) => field.replace(/^vouchers\.(\d+)/, (_, index) => `Voucher ${Number(index) + 1}`)
  .replace('.merchant_name', ' · Merchant name').replace('.code', ' · Code').replace('.expiry_days', ' · Expiry days')

export default function AdminCoinRewards() {
  const [tab, setTab] = useState<Tab>('inventory')
  const [mode, setMode] = useState<'upload' | 'manual'>('upload')
  const [filter, setFilter] = useState('available')
  const [offset, setOffset] = useState(0)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [vouchers, setVouchers] = useState<AdminVoucher[]>([])
  const [history, setHistory] = useState<AdminLevelReward[]>([])
  const [defaultDays, setDefaultDays] = useState(10)
  const [form, setForm] = useState({ merchant_name: '', code: '', expiry_days: '' })
  const [expiryDrafts, setExpiryDrafts] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [reload, setReload] = useState(0)
  const [selection, setSelection] = useState<VoucherFile | null>(null)
  const [importErrors, setImportErrors] = useState<Record<string, string>>({})
  const stockSummary = vouchers.length === 1 && offset
    ? `Showing voucher ${offset + 1}`
    : vouchers.length && (offset > 0 || nextOffset !== null)
      ? `Showing vouchers ${offset + 1}–${offset + vouchers.length}`
      : voucherCount(vouchers.length)

  useEffect(() => {
    let live = true
    setLoading(true); setError('')
    Promise.all([coinApi.rewardSettings(), coinApi.adminVouchers(filter, offset), coinApi.adminLevelRewards()])
      .then(([settings, stock, rewards]) => {
        if (!live) return
        setDefaultDays(settings.default_expiry_days)
        setVouchers(stock.items); setNextOffset(stock.next_offset); setHistory(rewards.items)
        setExpiryDrafts(Object.fromEntries(rewards.items.filter(row => row.expires_at && !row.expired).map(row => [row.id, String(Math.max(1, Math.ceil((new Date(row.expires_at!).getTime() - Date.now()) / 86_400_000)))])))
      }).catch(reason => { if (live) setError(reason instanceof Error ? reason.message : 'Voucher inventory could not be loaded.') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [filter, offset, reload])

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(''); setMessage('')
    try { await action(); setMessage(success); setReload(value => value + 1) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The reward update failed.') }
    finally { setBusy(false) }
  }

  const add = async (event: FormEvent) => {
    event.preventDefault()
    await run(async () => {
      await coinApi.addVoucher({ merchant_name: form.merchant_name, code: form.code, ...(form.expiry_days ? { expiry_days: Number(form.expiry_days) } : {}) })
      setForm(value => ({ ...value, merchant_name: '', code: '' }))
    }, 'Voucher added to the available pool.')
  }

  const chooseVoucherFile = async (file?: File) => {
    setSelection(file ? { file } : null)
    setImportErrors({})
    setError('')
    setMessage('')
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (data?.schema_version !== 1 || !Array.isArray(data.vouchers) || !data.vouchers.length || data.vouchers.length > 1000) {
        throw new Error('Use a version 1 JSON file with a vouchers array containing 1 to 1,000 entries.')
      }
      setSelection(current => current?.file === file ? { file, count: data.vouchers.length } : current)
    } catch (reason) {
      const error = reason instanceof SyntaxError ? 'Choose a valid JSON file.' : reason instanceof Error ? reason.message : 'Could not read the voucher file.'
      setSelection(current => current?.file === file ? { file, error } : current)
    }
  }

  const importVouchers = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selection?.count || busy) return
    const uploadForm = event.currentTarget
    setBusy(true)
    setError('')
    setMessage('')
    setImportErrors({})
    try {
      const result = await coinApi.importVouchers(selection.file)
      const added = result.added ? `${voucherCount(result.added)} added to available stock.` : 'No new vouchers were added.'
      const skipped = result.skipped ? ` Skipped ${voucherCount(result.skipped)} already in inventory or history.` : ''
      setMessage(added + skipped)
      uploadForm.reset()
      setSelection(null)
      setFilter('available')
      setOffset(0)
      setReload(value => value + 1)
    } catch (reason) {
      if (reason instanceof ApiError) setImportErrors(reason.fieldErrors)
      setError(reason instanceof Error ? reason.message : 'Could not import the voucher file.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <div className="admin-section-toolbar">
      <div className="admin-section-tabs" role="tablist" aria-label="Reward administration">
        <button type="button" role="tab" aria-selected={tab === 'inventory'} className={tab === 'inventory' ? 'active' : ''} onClick={() => setTab('inventory')}><Ticket size={16}/> Inventory</button>
        <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><History size={16}/> Reward history</button>
      </div>
      <button className="admin-refresh" type="button" disabled={busy || loading} onClick={() => setReload(value => value + 1)}><RefreshCw size={15}/> Refresh data</button>
    </div>

    <div className="coin-admin">
      {error && <p role="alert" className="admin-error">{error}</p>}
      {message && <p role="status" className="admin-success">{message}</p>}
      {tab === 'inventory' ? <div className="reward-inventory-layout">
        <section className="admin-panel reward-stock-panel">
          <div className="admin-panel-heading reward-stock-heading">
            <div>
              <h2>Voucher inventory</h2>
              {!loading && <p role="status">{stockSummary}</p>}
            </div>
            <label className="reward-stock-filter">
              <span>Status</span>
              <select value={filter} disabled={busy} onChange={event => { setFilter(event.target.value); setOffset(0) }}>
                <option value="available">Available</option>
                <option value="assigned">Assigned</option>
                <option value="retired">Retired</option>
                <option value="all">All statuses</option>
              </select>
            </label>
          </div>
          {loading ? <p role="status">Loading voucher inventory…</p> : !vouchers.length ? (
            <div className="reward-empty"><Gift size={22} aria-hidden="true"/><b>No vouchers in this view</b></div>
          ) : (
            <div className="coin-table-wrap reward-stock-table" tabIndex={0} role="region" aria-label="Vouchers">
              <table>
                <thead><tr>
                  <th scope="col">Voucher</th>
                  <th scope="col">Expiry</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="sr-only">Action</span></th>
                </tr></thead>
                <tbody>{vouchers.map(row => (
                  <tr key={row.id}>
                    <th scope="row"><strong>{row.merchant_name}</strong><code>{row.code}</code></th>
                    <td>{row.expiry_days} {row.expiry_days === 1 ? 'day' : 'days'}</td>
                    <td><span className={`reward-status is-${row.status}`}>{row.status}</span>
                      {row.assigned_at && <small className="reward-assigned-at">Assigned {fmt(row.assigned_at)}</small>}
                    </td>
                    <td>{row.status === 'available' && (
                      <button type="button" className="reward-retire" disabled={busy} aria-label={`Retire voucher for ${row.merchant_name}`} onClick={() => void run(() => coinApi.retireVoucher(row.id), 'Voucher retired from available stock.')}>
                        <Archive size={14} aria-hidden="true"/><span>Retire</span>
                      </button>
                    )}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {(offset > 0 || nextOffset !== null) && <div className="reward-inventory-pages">
            <button type="button" disabled={busy || loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - VOUCHER_PAGE_SIZE))}>Previous</button>
            <button type="button" disabled={busy || loading || nextOffset === null} onClick={() => { if (nextOffset !== null) setOffset(nextOffset) }}>Next</button>
          </div>}
        </section>

        <div className="reward-inventory-tools">
          <section className="admin-panel reward-voucher-form">
            <div className="admin-panel-heading">
              <div><h2>Add vouchers</h2><p>Available vouchers are assigned at qualifying level-ups from Bronze onward.</p></div>
            </div>
            <div className="admin-section-tabs" role="group" aria-label="Voucher entry method">
              <button type="button" className={mode === 'upload' ? 'active' : ''} aria-pressed={mode === 'upload'} disabled={busy} onClick={() => setMode('upload')}><Upload size={16}/>Upload JSON</button>
              <button type="button" className={mode === 'manual' ? 'active' : ''} aria-pressed={mode === 'manual'} disabled={busy} onClick={() => setMode('manual')}><Plus size={16}/>Add manually</button>
            </div>
            <form className="reward-voucher-upload" onSubmit={event => void importVouchers(event)} hidden={mode !== 'upload'}>
              <label className="admin-file-picker">
                <input type="file" accept=".json,application/json" aria-label="Voucher JSON file" required={!selection?.count} disabled={busy} onChange={event => void chooseVoucherFile(event.currentTarget.files?.[0])}/>
                <span className="admin-file-picker-icon"><Upload size={21} aria-hidden="true"/></span>
                <span className="reward-upload-filename"><strong>{selection ? 'Replace JSON file' : 'Choose JSON file'}</strong><small>{selection?.file.name ?? 'Up to 1,000 vouchers per file'}</small></span>
              </label>
              {selection?.error && <p className="reward-upload-error" role="alert">{selection.error}</p>}
              {selection?.count && <p className="reward-upload-status" role="status">{voucherCount(selection.count)} in the selected file.</p>}
              {selection && !selection.count && !selection.error && <p className="reward-upload-status" role="status">Reading voucher file…</p>}
              {Object.keys(importErrors).length > 0 && <ul className="reward-upload-error">
                {Object.entries(importErrors).map(([field, message]) => <li key={field}><b>{voucherField(field)}</b> · {message}</li>)}
              </ul>}
              <div className="reward-upload-actions">
                <a href={`${import.meta.env.BASE_URL}rewards/vouchers-template.json`} download><Download size={15} aria-hidden="true"/>JSON template</a>
                <button className="admin-primary" type="submit" disabled={!selection?.count || busy}>{busy ? 'Importing…' : 'Import vouchers'}</button>
              </div>
            </form>
            <form onSubmit={event => void add(event)} hidden={mode !== 'manual'}>
              <div className="reward-voucher-fields">
                <label>Merchant name<input required maxLength={120} value={form.merchant_name} placeholder="e.g. Swiggy" disabled={busy} onChange={event => setForm(value => ({ ...value, merchant_name: event.target.value }))}/></label>
                <label>Voucher code<input required maxLength={500} autoComplete="off" value={form.code} disabled={busy} onChange={event => setForm(value => ({ ...value, code: event.target.value }))}/></label>
                <div className="reward-inline-fields">
                  <label>Expiry (days)<input type="number" min={1} placeholder={`Default: ${defaultDays}`} value={form.expiry_days} disabled={busy} onChange={event => setForm(value => ({ ...value, expiry_days: event.target.value }))}/></label>
                  <button className="admin-primary" disabled={busy} type="submit">{busy ? 'Adding…' : 'Add voucher'}</button>
                </div>
              </div>
            </form>
          </section>

          <section className="admin-panel">
            <div className="admin-panel-heading">
              <div><h2>Default voucher expiry</h2><p>Applies to new vouchers without a custom duration.</p></div>
            </div>
            <form className="reward-inline-fields" onSubmit={event => {
              event.preventDefault()
              void run(() => coinApi.updateRewardSettings(defaultDays), 'Default voucher expiry saved.')
            }}>
              <label>Days<input aria-label="Default expiry days" type="number" min={1} required value={defaultDays} disabled={busy} onChange={event => setDefaultDays(Math.max(1, Number(event.target.value) || 1))}/></label>
              <button className="admin-refresh" type="submit" disabled={busy}><Save size={15}/> Save default</button>
            </form>
          </section>
        </div>
      </div> : (
        <section className="admin-panel">
          <div className="admin-panel-heading"><h2>Reward history</h2></div>
          <p className="reward-history-note">Issued vouchers and XP fallbacks are permanent records. Admin actions are audited.</p>
          {loading ? <p role="status">Loading reward history…</p> : !history.length ? (
            <div className="reward-empty"><History size={22} aria-hidden="true"/><b>No level rewards yet</b></div>
          ) : (
            <div className="coin-table-wrap">
              <table>
                <thead><tr><th>Learner</th><th>Level / zone</th><th>Reward</th><th>Status</th><th>Expiry (UTC)</th><th>Admin action</th></tr></thead>
                <tbody>{history.map(row => (
                  <tr key={row.id}>
                    <td>{row.display_name}</td>
                    <td>Level {row.level} · {row.zone}</td>
                    <td>{row.outcome === 'xp' ? `${row.xp_amount} XP` : <>{row.merchant_name}<br/><code>{row.voucher_code}</code></>}</td>
                    <td>{row.outcome === 'xp' ? 'Granted' : row.expired ? 'Expired · retired' : row.revealed_at ? 'Revealed · retired' : 'Assigned'}</td>
                    <td>{fmt(row.expires_at)}</td>
                    <td>{row.outcome === 'voucher' && !row.expired ? (
                      <div className="reward-admin-actions">
                        <input aria-label={`Expiry days for level ${row.level} voucher`} type="number" min={1} value={expiryDrafts[row.id] ?? '10'} onChange={event => setExpiryDrafts(value => ({ ...value, [row.id]: event.target.value }))}/>
                        <button type="button" disabled={busy} onClick={() => void run(() => coinApi.changeRewardExpiry(row.id, Number(expiryDrafts[row.id] || 10)), 'Expiry changed and learner notified.')}>Update expiry</button>
                        <button type="button" disabled={busy} onClick={() => { if (window.confirm('Retire this code and assign a replacement voucher or 100 XP?')) void run(() => coinApi.replaceReward(row.id), 'Reward replaced and recorded in history.') }}>Replace / revoke</button>
                      </div>
                    ) : '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  </>
}

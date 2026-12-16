import { useMemo, useState, type FormEvent } from 'react'
import { ArrowRight, Award, Building2, Check, Download, ExternalLink, FileJson, List, Map as MapIcon, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import { api, ApiError, type ApiRecord } from './api'
import './admin-certification-roadmaps.css'

type Step = { name: string; exam: string; note: string; url: string; optional: boolean; required: boolean }
type Draft = { id: string; provider_id: string; new_provider_name: string; area: string; role: string; title: string; summary: string; steps: Step[] }
const blankStep = (): Step => ({ name: '', exam: '', note: '', url: '', optional: false, required: false })
const blankDraft = (): Draft => ({ id: '', provider_id: '', new_provider_name: '', area: '', role: '', title: '', summary: '', steps: [blankStep()] })
const idOf = (item: ApiRecord) => String(item.id ?? '')
const nameOf = (item: ApiRecord) => String(item.name ?? item.title ?? idOf(item))
const providerOf = (journey: ApiRecord) => String(journey.provider_id ?? '')
const countRoadmaps = (count: number) => `${count} ${count === 1 ? 'roadmap' : 'roadmaps'}`
const newProvider = '__new_provider__'
const roadmapFiles = [
  ['azure.json', 'Microsoft Azure'],
  ['aws.json', 'AWS'],
  ['gcp.json', 'Google Cloud'],
  ['template.json', 'New organization template'],
]

type UploadSelection = { file: File; preview?: { name: string; slug: string; count: number }; error?: string }

export default function AdminCertificationRoadmaps({ providers, journeys, onChanged }: { providers: ApiRecord[]; journeys: ApiRecord[]; onChanged: () => Promise<void> }) {
  const [draft, setDraft] = useState<Draft>(blankDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [search, setSearch] = useState('')
  const [organization, setOrganization] = useState('')
  const [activeTab, setActiveTab] = useState<'add' | 'upload' | 'existing'>('existing')
  const [selection, setSelection] = useState<UploadSelection | null>(null)
  const [importErrors, setImportErrors] = useState<Record<string, string>>({})
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => ({ ...current, [key]: value }))
  const beginRoadmap = () => {
    if (!draft.id && !draft.provider_id) update('provider_id', organization)
    setActiveTab('add')
    setError('')
    setSuccess('')
  }
  const showOrganization = async (providerId: string) => {
    await onChanged()
    setOrganization(providerId)
    setSearch('')
    setActiveTab('existing')
  }
  const edit = (journey: ApiRecord) => {
    setDraft({
      id: idOf(journey), provider_id: String(journey.provider_id ?? ''), new_provider_name: '', area: String(journey.area ?? ''),
      role: String(journey.role ?? ''), title: String(journey.title ?? ''), summary: String(journey.summary ?? ''),
      steps: Array.isArray(journey.steps) && journey.steps.length ? journey.steps.map((step: ApiRecord) => ({
        name: String(step.name ?? step.credential_name ?? ''), exam: String(step.exam_code ?? step.exam ?? step.code ?? ''),
        note: String(step.note ?? ''), url: String(step.url ?? ''), optional: Boolean(step.optional ?? step.is_optional), required: Boolean(step.required ?? step.is_required),
      })) : [blankStep()],
    })
    setActiveTab('add')
    setError(''); setSuccess('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('')
    try {
      const providerId = draft.provider_id === newProvider
        ? String((await api.createProvider(draft.new_provider_name.trim())).id ?? '')
        : draft.provider_id
      if (!providerId) throw new Error('Choose or add a certification provider or organization.')
      const body = { provider_id: providerId, area: draft.area, role: draft.role, title: draft.title, summary: draft.summary, steps: draft.steps }
      if (draft.id) await api.updateJourney(draft.id, body)
      else await api.createJourney(body)
      setSuccess(draft.id ? 'Certification roadmap updated and visible to learners.' : 'Certification roadmap added and visible to learners.')
      await showOrganization(providerId)
      setDraft(blankDraft())
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save the certification roadmap.') }
    finally { setBusy(false) }
  }
  const remove = async (journey: ApiRecord) => {
    if (!window.confirm(`Remove the public roadmap “${nameOf(journey)}”?`)) return
    setBusy(true); setError(''); setSuccess('')
    try {
      await api.deleteJourney(idOf(journey))
      setSuccess('Certification roadmap removed from the public catalog.')
      if (draft.id === idOf(journey)) setDraft(blankDraft())
      await onChanged()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not remove the roadmap.') }
    finally { setBusy(false) }
  }
  const chooseFile = async (file: File | null) => {
    setSelection(file ? { file } : null)
    setImportErrors({})
    setError('')
    setSuccess('')
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      const name = typeof data?.provider?.name === 'string' ? data.provider.name.trim() : ''
      const slug = typeof data?.provider?.slug === 'string' ? data.provider.slug.trim() : ''
      if (data?.schema_version !== 1 || !name || !slug || !Array.isArray(data.roadmaps) || !data.roadmaps.length) {
        throw new Error('Use a version 1 roadmap file with an organization name, slug, and at least one roadmap.')
      }
      const preview = { name, slug, count: data.roadmaps.length }
      setSelection(current => current?.file === file ? { file, preview } : current)
    } catch (reason) {
      const error = reason instanceof SyntaxError ? 'Choose a valid JSON file.' : reason instanceof Error ? reason.message : 'Could not read the roadmap file.'
      setSelection(current => current?.file === file ? { file, error } : current)
    }
  }
  const upload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selection?.preview || busy) return
    const form = event.currentTarget
    setBusy(true)
    setError('')
    setSuccess('')
    setImportErrors({})
    try {
      const result = await api.importJourneys(selection.file)
      setSuccess(`${result.provider_created ? 'Organization added. ' : ''}${result.provider_name} roadmaps published. ${result.created} added, ${result.updated} updated.`)
      form.reset()
      setSelection(null)
      await showOrganization(result.provider_id)
    } catch (reason) {
      if (reason instanceof ApiError) setImportErrors(reason.fieldErrors)
      setError(reason instanceof Error ? reason.message : 'Could not upload the roadmap file.')
    } finally {
      setBusy(false)
    }
  }
  const providerNames = useMemo(() => new Map(providers.map(provider => [idOf(provider), nameOf(provider)])), [providers])
  const organizations = useMemo(() => {
    const counts = new Map<string, number>()
    for (const journey of journeys) {
      const id = providerOf(journey)
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    for (const id of providerNames.keys()) if (!counts.has(id)) counts.set(id, 0)
    return [...counts].map(([id, count]) => ({ id, name: providerNames.get(id) ?? id, count }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [journeys, providerNames])
  const selectedOrganization = organizations.find(provider => provider.id === organization)
  const providerSlug = providers.find(provider => idOf(provider) === draft.provider_id)?.slug
  const existingUploadProvider = providers.find(provider => provider.slug === selection?.preview?.slug)
  const searchTerm = search.trim().toLowerCase()
  const visibleJourneys = useMemo(() => journeys.filter(journey => {
    const providerId = providerOf(journey)
    if (organization && providerId !== organization) return false
    if (!searchTerm) return true
    const steps: ApiRecord[] = Array.isArray(journey.steps) ? journey.steps : []
    return [nameOf(journey), journey.area, journey.role, providerNames.get(providerId), ...steps.flatMap(step => [step.name, step.exam])]
      .some(value => String(value ?? '').toLowerCase().includes(searchTerm))
  }), [journeys, organization, providerNames, searchTerm])
  return <>
    {error && <div className="admin-alert error" role="alert">{error}</div>}{success && <div className="admin-alert success" role="status">{success}</div>}
    <nav className="admin-section-tabs" aria-label="Certification roadmap sections" role="tablist">
      <button type="button" role="tab" aria-selected={activeTab === 'existing'} className={activeTab === 'existing' ? 'active' : ''} disabled={busy} onClick={() => setActiveTab('existing')}><List size={17}/><span>Existing roadmaps</span></button>
      <button type="button" role="tab" aria-selected={activeTab === 'add'} className={activeTab === 'add' ? 'active' : ''} disabled={busy} onClick={beginRoadmap}><Plus size={17}/><span>{draft.id ? 'Edit roadmap' : 'Add roadmap'}</span></button>
      <button type="button" role="tab" aria-selected={activeTab === 'upload'} className={activeTab === 'upload' ? 'active' : ''} disabled={busy} onClick={() => { setActiveTab('upload'); setError(''); setImportErrors({}) }}><Upload size={17}/><span>Upload JSON</span></button>
    </nav>
    <section className="admin-roadmap-editor admin-roadmap-upload" hidden={activeTab !== 'upload'}>
      <div className="admin-roadmap-editor-heading">
        <div>
          <h2>Upload certification roadmaps</h2>
          <p>Upload one file per organization. Matching roadmap IDs are updated when you publish.</p>
        </div>
      </div>
      <form onSubmit={upload}>
        <div className="admin-roadmap-upload-fields">
          <div className="admin-roadmap-upload-main">
            <label className="admin-file-picker">
              <input type="file" aria-label="Roadmap JSON file" accept=".json,application/json" required disabled={busy} onChange={event => void chooseFile(event.currentTarget.files?.[0] ?? null)}/>
              <span className="admin-file-picker-icon"><Upload size={22} aria-hidden="true"/></span>
              <span><strong>{selection ? 'Replace JSON file' : 'Choose JSON file'}</strong><small>{selection?.file.name ?? 'One organization per file'}</small></span>
            </label>
            {selection?.error && <p className="admin-roadmap-file-error" role="alert">{selection.error}</p>}
            {selection && !selection.error && !selection.preview && <p role="status">Reading roadmap file…</p>}
            {selection?.preview && <div className="admin-roadmap-upload-preview" role="status">
              <Building2 size={19} aria-hidden="true"/>
              <div><strong>{selection.preview.name}</strong><span>{countRoadmaps(selection.preview.count)} · <code>{selection.preview.slug}</code></span></div>
              <span className="admin-roadmap-organization-badge">{existingUploadProvider ? 'Existing organization' : 'New organization'}</span>
            </div>}
            {Object.keys(importErrors).length > 0 && <ul className="admin-roadmap-import-errors">
              {Object.entries(importErrors).map(([field, message]) => <li key={field}><code>{field}</code> {message}</li>)}
            </ul>}
          </div>
          <aside className="admin-roadmap-downloads" aria-label="Roadmap templates">
            <h3>Download a template</h3>
            {roadmapFiles.map(([filename, name]) => (
              <a key={filename} href={`${import.meta.env.BASE_URL}roadmaps/${filename}`} download>
                <FileJson size={16} aria-hidden="true"/><span>{name}</span><Download size={15} aria-hidden="true"/>
              </a>
            ))}
          </aside>
        </div>
        <footer className="admin-roadmap-submit">
          <span>Submitting publishes the roadmaps to Certifications.</span>
          <button className="admin-roadmap-publish" type="submit" disabled={!selection?.preview || busy}>{busy ? 'Publishing…' : 'Publish roadmaps'}<ArrowRight size={16}/></button>
        </footer>
      </form>
    </section>
    <div className={`admin-roadmaps-layout${activeTab === 'add' ? '' : ' is-hidden'}`}>
      <section className="admin-roadmap-editor">
        <div className="admin-roadmap-editor-heading"><div><span className="admin-roadmap-kicker">{draft.id ? 'UPDATE PUBLIC GUIDE' : 'NEW PUBLIC GUIDE'}</span><h2>{draft.id ? 'Edit roadmap' : 'Build a roadmap'}</h2><p>Start with the organization and pathway, then add each certification milestone.</p></div>{draft.id && <button type="button" className="admin-roadmap-cancel-icon" aria-label="Cancel editing" onClick={() => { setDraft(blankDraft()); setError(''); setSuccess('') }}><X size={18}/></button>}</div>
        <form className="admin-roadmap-form" onSubmit={save}>
          <section className="admin-roadmap-form-section"><div className="admin-roadmap-section-label"><span>01</span><div><b>Pathway details</b><small>Choose how learners will find this roadmap.</small></div></div><div className="admin-roadmap-fields">
            <div className="admin-roadmap-organization-field admin-roadmap-wide">
              {draft.provider_id === newProvider ? <>
                <div className="admin-roadmap-organization-heading"><strong><Building2 size={16}/> New organization</strong><button type="button" onClick={() => update('provider_id', organization)}>Choose existing</button></div>
                <label className="admin-roadmap-field">Organization name<input required maxLength={200} placeholder="e.g. Cisco" value={draft.new_provider_name} onChange={event => update('new_provider_name', event.target.value)}/></label>
                <small>The organization will appear on Certifications when you publish its roadmap.</small>
              </> : <>
                <label className="admin-roadmap-field">Certification organization<select required value={draft.provider_id} onChange={event => update('provider_id', event.target.value)}><option value="">Select an organization</option>{providers.map(provider => <option key={idOf(provider)} value={idOf(provider)}>{nameOf(provider)}</option>)}</select></label>
                <div className="admin-roadmap-organization-heading">{providerSlug && <small>JSON slug <code>{String(providerSlug)}</code></small>}<button type="button" onClick={() => update('provider_id', newProvider)}><Plus size={15}/> New organization</button></div>
              </>}
            </div>
            {draft.id && <label className="admin-roadmap-field admin-roadmap-wide">JSON roadmap ID<input value={draft.id} readOnly /></label>}
            <label className="admin-roadmap-field">Topic or discipline<input required maxLength={200} placeholder="Networking, programming, data…" value={draft.area} onChange={event => update('area', event.target.value)}/><small>Shown as a category tag.</small></label>
            <label className="admin-roadmap-field">Target role<input required maxLength={200} placeholder="Network engineer, Python developer…" value={draft.role} onChange={event => update('role', event.target.value)}/><small>Who this pathway is designed for.</small></label>
            <label className="admin-roadmap-field admin-roadmap-wide">Roadmap title<input required maxLength={250} placeholder="Become a network security specialist" value={draft.title} onChange={event => update('title', event.target.value)}/></label>
            <label className="admin-roadmap-field admin-roadmap-wide">Short introduction<textarea required maxLength={2000} rows={3} placeholder="Describe what learners will be able to do after completing this pathway." value={draft.summary} onChange={event => update('summary', event.target.value)}/></label>
          </div></section>
          <section className="admin-roadmap-form-section"><div className="admin-roadmap-section-label"><span>02</span><div><b>Certification milestones</b><small>Put milestones in the order learners should follow.</small></div></div><div className="admin-roadmap-steps">{draft.steps.map((step, index) => <fieldset className="admin-roadmap-step-card" key={index}>
            <legend className="sr-only">Milestone {index + 1}</legend><div className="admin-roadmap-step-head"><span className="admin-roadmap-step-number">{String(index + 1).padStart(2, '0')}</span><div><b>Milestone {index + 1}</b><small>{step.optional ? 'Optional · learners can skip this step' : 'Required part of this roadmap'}</small></div>{draft.steps.length > 1 && <button type="button" className="admin-roadmap-remove-step" aria-label={`Remove milestone ${index + 1}`} onClick={() => update('steps', draft.steps.filter((_, i) => i !== index))}><Trash2 size={16}/></button>}</div>
            <div className="admin-roadmap-fields"><label className="admin-roadmap-field">Certification name<input required maxLength={250} placeholder="Cisco Certified Network Associate" value={step.name} onChange={event => update('steps', draft.steps.map((item, i) => i === index ? { ...item, name: event.target.value } : item))}/></label><label className="admin-roadmap-field">Certification code<input required maxLength={120} placeholder="CCNA · 200-301" value={step.exam} onChange={event => update('steps', draft.steps.map((item, i) => i === index ? { ...item, exam: event.target.value } : item))}/></label>
              <label className="admin-roadmap-field admin-roadmap-wide">Guidance or prerequisites <span className="admin-roadmap-optional-hint">Optional</span><textarea maxLength={2000} rows={2} placeholder="Add useful prerequisites or preparation advice." value={step.note} onChange={event => update('steps', draft.steps.map((item, i) => i === index ? { ...item, note: event.target.value } : item))}/></label><label className="admin-roadmap-field admin-roadmap-wide">Official certification page <span className="admin-roadmap-optional-hint">Optional</span><input type="url" placeholder="https://…" value={step.url} onChange={event => update('steps', draft.steps.map((item, i) => i === index ? { ...item, url: event.target.value } : item))}/></label>
            </div><div className="admin-roadmap-step-options"><label className={`admin-roadmap-option${step.optional ? ' selected' : ''}`}><input type="checkbox" checked={step.optional} onChange={event => update('steps', draft.steps.map((item, i) => i === index ? { ...item, optional: event.target.checked, required: event.target.checked ? false : item.required } : item))}/><span className="admin-roadmap-option-icon">{step.optional ? <Check size={16}/> : <Award size={16}/>}</span><span><b>Optional foundation</b><small>Learners can skip this certification.</small></span></label><label className={`admin-roadmap-option${step.required ? ' selected' : ''}`}><input type="checkbox" checked={step.required} disabled={step.optional} onChange={event => update('steps', draft.steps.map((item, i) => i === index ? { ...item, required: event.target.checked, optional: event.target.checked ? false : item.optional } : item))}/><span className="admin-roadmap-option-icon">{step.required ? <Check size={16}/> : <ArrowRight size={16}/>}</span><span><b>Required milestone</b><small>{step.optional ? 'Unavailable for optional steps.' : 'Mark this step as a required goal.'}</small></span></label></div>
          </fieldset>)}</div><button type="button" className="admin-roadmap-add-step" onClick={() => update('steps', [...draft.steps, blankStep()])} disabled={draft.steps.length >= 50}><Plus size={17}/>Add another milestone<span>{draft.steps.length}/50</span></button></section>
          <footer className="admin-roadmap-submit"><span>{draft.steps.length} {draft.steps.length === 1 ? 'milestone' : 'milestones'} in this roadmap</span><div>{draft.id && <button type="button" onClick={() => { setDraft(blankDraft()); setError(''); setSuccess('') }}>Cancel</button>}<button className="admin-roadmap-publish" disabled={busy}>{busy ? 'Saving…' : draft.id ? 'Save changes' : 'Publish roadmap'}<ArrowRight size={16}/></button></div></footer>
        </form>
      </section>
      <aside className="admin-roadmap-side-note"><div className="admin-roadmap-side-icon"><Building2 size={20}/></div><b>Made for every certification field</b><p>Add roadmaps for cloud, networking, programming, security, data, and any other discipline.</p><div><Check size={15}/>Provider and organization agnostic</div><div><Check size={15}/>Steps can link to official exam pages</div><div><Check size={15}/>Optional foundations are labeled for learners</div></aside>
    </div>
    <section className={`admin-roadmap-list-section${activeTab === 'existing' ? '' : ' is-hidden'}`}>
      <div className="admin-roadmap-list-heading">
        <h2>{selectedOrganization ? `${selectedOrganization.name} roadmaps` : 'Published roadmaps'}</h2>
        <span role="status">{countRoadmaps(visibleJourneys.length)}</span>
      </div>
      <div className="admin-roadmap-list-filters">
        <label className="admin-roadmap-field">Organization
          <select value={organization} onChange={event => setOrganization(event.target.value)}>
            <option value="">All organizations ({journeys.length})</option>
            {organizations.map(provider => <option key={provider.id} value={provider.id}>{provider.name} ({provider.count})</option>)}
          </select>
        </label>
        <label className="admin-roadmap-field">Search roadmaps
          <span className="admin-roadmap-search"><Search size={16} aria-hidden="true"/><input type="search" placeholder="Title, role, or exam code" value={search} onChange={event => setSearch(event.target.value)}/></span>
        </label>
        {(organization || search) && <button className="admin-roadmap-clear" type="button" onClick={() => { setSearch(''); setOrganization('') }}>Clear filters</button>}
      </div>
      {visibleJourneys.length ? <div className="admin-roadmap-list">{visibleJourneys.map((journey, index) => <article className="admin-roadmap-list-card" key={idOf(journey) || index}><span className="admin-roadmap-list-icon"><MapIcon size={18}/></span><div className="admin-roadmap-list-copy"><span>{providerNames.get(providerOf(journey)) ?? providerOf(journey)}</span><b>{nameOf(journey)}</b><small>{journey.area || 'General'} <i>·</i> {journey.role || 'Open pathway'} <i>·</i> {Array.isArray(journey.steps) ? journey.steps.length : 0} milestones</small></div>{journey.summary && <p>{String(journey.summary)}</p>}<div className="admin-roadmap-list-actions"><button type="button" aria-label={`Edit ${nameOf(journey)}`} disabled={busy} onClick={() => edit(journey)}><Pencil size={15}/>Edit</button><a href={`/certifications?roadmap=${encodeURIComponent(idOf(journey))}`} target="_blank" rel="noreferrer" aria-label={`Preview ${nameOf(journey)}`}><ExternalLink size={15}/></a><button type="button" className="danger" disabled={busy} aria-label={`Remove ${nameOf(journey)}`} onClick={() => void remove(journey)}><Trash2 size={15}/></button></div></article>)}</div> : <div className="admin-roadmap-empty"><MapIcon size={23}/><b>{searchTerm ? 'No matching roadmaps' : 'No roadmaps published yet'}</b>{searchTerm ? <span>Try another search term or organization.</span> : <button type="button" className="admin-roadmap-clear" disabled={busy} onClick={beginRoadmap}>Add a roadmap</button>}</div>}
    </section>
  </>
}

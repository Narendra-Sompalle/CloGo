import { ArrowRight, BookOpen, CheckCircle2, Flag, Map, Users } from 'lucide-react'
import type { AdminOverview } from './api'
import './admin-dashboard.css'

const numbers = new Intl.NumberFormat()
const refreshedAt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function AdminDashboard({ summary, onCourses, onRoadmaps, onReports }: {
  summary: AdminOverview
  onCourses: () => void
  onRoadmaps: () => void
  onReports: () => void
}) {
  const followUp = [
    {
      name: 'Unpublished courses',
      detail: 'Linked courses waiting to be published.',
      count: summary.follow_up.unpublished_courses,
      open: onCourses,
    },
    {
      name: 'Paths without a certification',
      detail: 'These paths need a certification link to appear in the catalog.',
      count: summary.follow_up.unlinked_paths,
      open: onCourses,
    },
    {
      name: 'Hidden roadmaps',
      detail: 'These roadmaps have no publicly visible milestones.',
      count: summary.follow_up.hidden_roadmaps,
      open: onRoadmaps,
    },
  ].filter(item => item.count > 0)

  return <>
    <div className="admin-dashboard-metrics">
      <article>
        <div className="admin-metric-label"><Users size={18} aria-hidden="true"/><h2>Registered learners</h2></div>
        <strong>{numbers.format(summary.registered_learners)}</strong>
        <p>{numbers.format(summary.new_learners_30_days)} joined in the last 30 days</p>
      </article>
      <article>
        <div className="admin-metric-label"><BookOpen size={18} aria-hidden="true"/><h2>Published courses</h2></div>
        <strong>{numbers.format(summary.published_courses)}</strong>
        <button type="button" className="admin-dashboard-link" onClick={onCourses}>Manage courses <ArrowRight size={14}/></button>
      </article>
      <article>
        <div className="admin-metric-label"><Map size={18} aria-hidden="true"/><h2>Published roadmaps</h2></div>
        <strong>{numbers.format(summary.published_roadmaps)}</strong>
        <button type="button" className="admin-dashboard-link" onClick={onRoadmaps}>Manage roadmaps <ArrowRight size={14}/></button>
      </article>
      <article>
        <div className="admin-metric-label"><Flag size={18} aria-hidden="true"/><h2>Open discussion reports</h2></div>
        <strong>{numbers.format(summary.open_reports)}</strong>
        <button type="button" className="admin-dashboard-link" onClick={onReports}>Review reports <ArrowRight size={14}/></button>
      </article>
    </div>

    <div className="admin-dashboard-details">
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h2>Catalog by organization</h2>
            <p>A certification can appear in the directory before a course is published.</p>
          </div>
        </div>
        {summary.organizations.length ? (
          <div className="admin-dashboard-table" tabIndex={0} role="region" aria-label="Catalog counts by organization">
            <table>
              <thead><tr><th scope="col">Organization</th><th scope="col">Directory certifications</th><th scope="col">Published courses</th><th scope="col">Published roadmaps</th></tr></thead>
              <tbody>{summary.organizations.map(org => (
                <tr key={org.id}>
                  <th scope="row">{org.name}</th>
                  <td>{numbers.format(org.directory_certifications)}</td>
                  <td>{numbers.format(org.published_courses)}</td>
                  <td>{numbers.format(org.published_roadmaps)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p>No certification organizations have been added yet.</p>}
      </section>

      <section className="admin-panel">
        <div className="admin-panel-heading"><h2>Catalog follow-up</h2></div>
        {followUp.length ? <ul className="admin-dashboard-follow-up">{followUp.map(item => (
          <li key={item.name}>
            <button type="button" onClick={item.open}>
              <span><strong>{item.name}</strong><small>{item.detail}</small></span>
              <b>{numbers.format(item.count)}</b>
              <ArrowRight size={15} aria-hidden="true"/>
            </button>
          </li>
        ))}</ul> : <p className="admin-dashboard-clear"><CheckCircle2 size={18} aria-hidden="true"/>No catalog items need attention.</p>}
      </section>
    </div>
    <p className="admin-dashboard-timestamp">Last updated <time dateTime={summary.generated_at}>{refreshedAt.format(new Date(summary.generated_at))}</time></p>
  </>
}

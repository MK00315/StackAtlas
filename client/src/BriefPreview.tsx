import { download, type buildBrief } from './brief';

export function BriefPreview({ brief }: { brief: ReturnType<typeof buildBrief> }) {
  const { report, markdown } = brief;
  const { impact, selections, findings, files, services } = report;
  return (
    <article className="brief-result" aria-labelledby="preview-title">
      <div className="panel-heading">
        <div>
          <h3 id="preview-title">Export preview</h3>
          <p className="generation" role="status">
            Generation — {report.generation}{report.provider && ' · ' + report.provider}
            {report.focus && ' · ' + report.focus}
          </p>
        </div>
        <div className="export-actions">
          <button className="button secondary" onClick={() => download('stackatlas-brief.md', 'text/markdown', markdown)}>Markdown</button>
          <button className="button secondary" onClick={() => download('stackatlas-brief.json', 'application/json', JSON.stringify(report, null, 2) + '\n')}>JSON</button>
        </div>
      </div>
      <div className="brief-summary">
        <h3>{report.task}</h3>
        <p>{report.repository} · {report.revision?.slice(0, 8) ?? report.defaultBranch}</p>
        {selections.length > 0 ? <ul className="selection-list">
          {selections.map(({ name, reason }) => <li key={name}><code>{name}</code><span>{reason}</span></li>)}
        </ul> : <p>{report.selection === 'repository summary'
          ? 'No close matches. Showing a repository summary.'
          : 'Matched project evidence without a clear service association.'}</p>}
        {!!selections.length && <dl className="brief-impact">
          <div><dt>Direct dependents</dt><dd>{impact.direct.join(', ') || 'None identified'}</dd></div>
          <div><dt>Indirect dependents</dt><dd>{impact.indirect.join(', ') || 'None identified'}</dd></div>
        </dl>}
      </div>
      <h4>Recommended steps</h4>
      <ol>{report.plan.map(step => <li key={step} className={step === report.nextStep ? 'priority' : undefined}>{step}</li>)}</ol>
      <details>
        <summary>Files to inspect ({files.length})</summary>
        {files.map(path => <p key={path}><code>{path}</code></p>)}
      </details>
      <details>
        <summary>Services and dependencies ({services.length} {services.length === 1 ? 'service' : 'services'})</summary>
        {services.map(item => <p key={item.name}><strong>{item.name}</strong> {item.image}</p>)}
        {report.dependencies.map(edge => <p key={edge.from + ':' + edge.to}>{edge.from} depends on {edge.to}</p>)}
        {impact.inferred.map(edge => <p key={edge.from + ':' + edge.to}>{edge.from} links to {edge.to} · Confirm runtime usage</p>)}
      </details>
      {!!findings.length && <details>
        <summary>Configuration findings ({findings.length})</summary>
        {findings.map(item => <div key={item.id}>
          <p><strong>{item.service} · {item.title}</strong> ({item.severity})</p>
          <p>{item.evidence} {item.impact} {item.recommendation}</p>
        </div>)}
      </details>}
      <details><summary>Full Markdown including notes</summary><pre tabIndex={0}>{markdown}</pre></details>
    </article>
  );
}

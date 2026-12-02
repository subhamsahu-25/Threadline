import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, FileText, FileWarning } from 'lucide-react';
import { api } from '../../lib/api.js';
import { formatBytes, formatDateTime } from '../../lib/format.js';
import { Badge, Drawer, EmptyState, ErrorState, Spinner } from '../ui.jsx';

export default function DocumentDrawer({ projectId, source, open, onClose }) {
  const [list, setList] = useState({ loading: false, error: null, data: null });
  const [selected, setSelected] = useState(null);
  const [document, setDocument] = useState({ loading: false, error: null, data: null });

  useEffect(() => {
    if (!open || !source) return undefined;
    let active = true;
    setSelected(null);
    setDocument({ loading: false, error: null, data: null });
    setList({ loading: true, error: null, data: null });
    api
      .get(`/api/projects/${projectId}/documents?sourceId=${source.id}`)
      .then((data) => {
        if (active) setList({ loading: false, error: null, data });
      })
      .catch((error) => {
        if (active) setList({ loading: false, error, data: null });
      });
    return () => {
      active = false;
    };
  }, [projectId, source, open]);

  const openDocument = async (documentId) => {
    setSelected(documentId);
    setDocument({ loading: true, error: null, data: null });
    try {
      const data = await api.get(`/api/projects/${projectId}/documents/${documentId}`);
      setDocument({ loading: false, error: null, data });
    } catch (error) {
      setDocument({ loading: false, error, data: null });
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={selected ? document.data?.document.title || 'Document' : 'Source documents'}
      subtitle={source?.name}
      width="max-w-3xl"
      footer={
        <p className="text-[10.5px] text-ink-muted">
          Opening a document records a <span className="font-mono">document.viewed</span> audit event.
        </p>
      }
    >
      {selected ? (
        <div>
          <button
            type="button"
            onClick={() => {
              setSelected(null);
              setDocument({ loading: false, error: null, data: null });
            }}
            className="mb-4 inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-brand-700 hover:text-brand-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to document list
          </button>
          {document.loading ? (
            <div className="flex items-center justify-center py-16">
              <Spinner className="h-6 w-6" />
            </div>
          ) : document.error ? (
            <ErrorState title="Document unavailable" error={document.error} />
          ) : document.data ? (
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge tone="navy">{document.data.document.kind}</Badge>
                <Badge tone="slate">Revision {document.data.document.revision}</Badge>
                <span className="font-mono text-[10px] text-ink-muted">
                  {document.data.chunks.length} chunks · {formatBytes(document.data.document.size)}
                </span>
              </div>
              {document.data.document.parseWarnings?.length > 0 && (
                <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-900">
                  {document.data.document.parseWarnings.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                </div>
              )}
              <pre className="max-h-[62vh] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-white p-4 font-mono text-[11.5px] leading-6 text-ink-soft">
                {document.data.rawText}
              </pre>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          {list.loading ? (
            <div className="flex items-center justify-center py-16">
              <Spinner className="h-6 w-6" />
            </div>
          ) : list.error ? (
            <ErrorState title="Could not load documents" error={list.error} />
          ) : list.data?.documents?.length ? (
            <div className="space-y-2">
              {list.data.documents.map((document) => (
                <button
                  key={document.id}
                  type="button"
                  onClick={() => openDocument(document.id)}
                  className="flex w-full items-start gap-3 rounded-lg border border-line bg-white px-3.5 py-3 text-left transition hover:border-brand-300 hover:bg-brand-50/30"
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-ink-muted">
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-semibold text-ink">{document.title}</span>
                    <span className="mt-0.5 block font-mono text-[10px] text-ink-muted">
                      {document.kind} · {document.chunkCount} chunks ·{' '}
                      {formatDateTime(document.occurredAt)}
                    </span>
                    {document.parseWarnings?.length > 0 && (
                      <span className="mt-1 inline-flex items-center gap-1 text-[10.5px] text-amber-700">
                        <FileWarning className="h-3 w-3" /> {document.parseWarnings.length} parse warning(s)
                      </span>
                    )}
                  </span>
                  <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={FileText}
              title="No documents in this source"
              description="The source may still be queued, or its ingestion may have failed. Check the source status."
            />
          )}
        </>
      )}
    </Drawer>
  );
}

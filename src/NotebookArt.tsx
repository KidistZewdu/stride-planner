import './notebook-art.css'

export function NotebookArt({ className }: { className?: string }) {
  return (
    <div className={className ? `notebook-art ${className}` : 'notebook-art'} aria-hidden="true">
      <span className="notebook-art-pencil" />
      <span className="notebook-art-sparkle" />
      <div className="notebook-art-book">
        <span className="notebook-art-page notebook-art-page-left" />
        <span className="notebook-art-page notebook-art-page-right" />
      </div>
    </div>
  )
}

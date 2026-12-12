export function MediaView({ item, ambient, className }) {
  if (item.kind === 'video') {
    return ambient ? (
      <video
        className={className}
        src={item.url}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        aria-label={item.alt || item.caption || 'SteelWise video'}
      />
    ) : (
      <video
        className={className}
        src={item.url}
        controls
        playsInline
        preload="metadata"
        aria-label={item.alt || item.caption || 'SteelWise video'}
      />
    );
  }
  return <img className={className} src={item.url} alt={item.alt || item.caption || 'SteelWise screen'} loading="lazy" />;
}

/** A picture or video in a browser-window frame. `chrome` shows the window bar; `ambient` plays a video silently on a loop. */
export default function Media({ item, chrome = true, ambient, showCaption = true }) {
  if (!item) return null;
  return (
    <figure style={{ margin: 0 }}>
      <div className="frame">
        {chrome && (
          <div className="bar" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        )}
        <MediaView item={item} ambient={ambient} />
      </div>
      {showCaption && item.caption ? <figcaption className="caption">{item.caption}</figcaption> : null}
    </figure>
  );
}

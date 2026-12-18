import { h } from '@ton-ai/atom/jsx-runtime';
import { useState, useEffect, useRef, useCallback } from '@ton-ai/atom/hooks';
import type { ImageSpec } from '../types.js';
import { getLogger, isEnabled } from '@ton-ai/gram-debug';
import { retainPhotoBlobUrl, releasePhotoBlobUrl } from '../components/media-source.js';

const imgLog = getLogger('gram-ui:image');

function imageLogId(id: string): string {
  if (!id) return '';
  if (id.startsWith('data:')) {
    const comma = id.indexOf(',');
    const head = comma > 0 ? id.slice(5, comma) : 'inline';
    return 'data:' + head + '(len=' + id.length + ')';
  }
  if (id.length > 120) return id.slice(0, 120) + '...(len=' + id.length + ')';
  return id;
}

function imageLoad(url: string, signal: AbortSignal): Promise<{ url: string; w: number; h: number }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted'));
    const img = new window.Image();
    const finish = () => {
      const d = (img as HTMLImageElement & { decode?: () => Promise<void> }).decode;
      const done = () => resolve({ url, w: img.naturalWidth, h: img.naturalHeight });
      if (typeof d === 'function') {
        d.call(img).catch(() => {}).then(done);
      } else {
        done();
      }
    };
    img.onload = finish;
    img.onerror = () => reject(new Error('Failed to load'));
    signal.addEventListener('abort', () => {
      img.onload = null;
      img.onerror = null;
      reject(new DOMException('Aborted'));
    }, { once: true });
    img.src = url;
  });
}

export function Image(props: {
  image: ImageSpec;
  width?: number;
  height?: number;
  maxWidth?: number;
  maxHeight?: number;
  fluid?: boolean;
  lazy?: boolean;
  rounded?: boolean;
  onOpenViewer?: (id: string) => void;
  onLoad?: () => void;
}) {
  const { image, width, height, maxWidth, maxHeight, fluid = false, lazy = true, rounded = false, onOpenViewer, onLoad } = props;

  const [visible, setVisible] = useState(!lazy);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [currentSrc, setCurrentSrc] = useState(image.thumbnail?.url || '');
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [naturalIsThumb, setNaturalIsThumb] = useState(false);
  const [attachTick, setAttachTick] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const handleRef = useCallback((el: HTMLDivElement | null) => {
    if (rootRef.current === el) return;
    rootRef.current = el;
    setAttachTick(t => t + 1);
  }, []);

  // Keep displayed blob URLs alive: protect against gram-media LRU eviction
  // while this component renders the image. Single place for every image.
  useEffect(() => {
    if (!currentSrc || !currentSrc.startsWith('blob:')) return;
    retainPhotoBlobUrl(currentSrc);
    return () => { releasePhotoBlobUrl(currentSrc); };
  }, [currentSrc]);

  useEffect(() => {
    if (!lazy || visible) return;
    const el = rootRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '100px' });
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, [lazy, visible, attachTick]);

  useEffect(() => {
    if (!visible) return;
    const ac = new AbortController();
    const srcs: string[] = [];

    if (image.medium?.url) srcs.push(image.medium.url);
    if (image.original?.url) srcs.push(image.original.url);
    if (image.thumbnail?.url) srcs.push(image.thumbnail.url);
    const logId = imageLogId(image.id);
    imgLog.info('[Image] load start', logId, 'srcs:', srcs.length, 'visible:', visible, 'thumb:', !!image.thumbnail?.url, 'medium:', !!image.medium?.url, 'original:', !!image.original?.url);

    if (srcs.length === 0) {
      return;
    }

    if (error) setError(false);

  if (!currentSrc && image.thumbnail?.url) setCurrentSrc(image.thumbnail.url);

    (async () => {
      for (const url of srcs) {
        if (ac.signal.aborted) return;
        try {
          const res = await imageLoad(url, ac.signal);
          if (!ac.signal.aborted) {
            imgLog.info('[Image] loaded', logId, 'len:', url.length, 'natural:', res.w + 'x' + res.h);
            setCurrentSrc(res.url);
            if (res.w > 0 && res.h > 0) {
              setNatural({ w: res.w, h: res.h });
              setNaturalIsThumb(url === image.thumbnail?.url);
            }

            if (url !== image.thumbnail?.url) setLoaded(true);
            setError(false);
            onLoad?.();
            return;
          }
        } catch {
          imgLog.info('[Image] load FAIL', logId, 'len:', url.length);
          continue;
        }
      }
      if (!ac.signal.aborted) {
        imgLog.info('[Image] all srcs failed', logId);
        setError(true);
      }
    })();

    return () => { ac.abort(); };
  }, [visible, image.thumbnail?.url, image.medium?.url, image.original?.url]);

  useEffect(() => {
    if (error) {
      const hasUrl = !!(image.original?.url || image.medium?.url || image.thumbnail?.url);
      if (hasUrl) setError(false);
    }
  }, [error, image.thumbnail?.url, image.medium?.url, image.original?.url]);

  const specW = image.width || 0;
  const specH = image.height || 0;
  const naturalW = !naturalIsThumb && natural ? natural.w || 0 : 0;
  const naturalH = !naturalIsThumb && natural ? natural.h || 0 : 0;
  const srcW = specW > 0 && specH > 0 ? specW : (naturalW || specW);
  const srcH = specW > 0 && specH > 0 ? specH : (naturalH || specH);
  const hasAspect = srcW > 0 && srcH > 0;
  const previewSrc = image.thumbnail?.url || image.medium?.url || '';
  const lazyPreviewSrc = image.thumbnail?.url || '';

  let imgW: number;
  let imgH: number;
  if (width != null && height != null) {
    imgW = width;
    imgH = height;
  } else if (hasAspect) {
    const aspect = srcW / srcH;
    imgW = width ?? Math.min(srcW, maxWidth ?? 320);
    imgH = imgW / aspect;
    if (height != null && imgH > height) { imgH = height; imgW = imgH * aspect; }
    if (maxWidth && imgW > maxWidth) { imgW = maxWidth; imgH = imgW / aspect; }
    if (maxHeight && imgH > maxHeight) { imgH = maxHeight; imgW = imgH * aspect; }
  } else {
    imgW = width ?? (maxWidth != null ? Math.min(maxWidth, 320) : 320);
    imgH = height ?? 96;
  }
  const exactFill = width != null && height != null ? `width:${Math.round(width)}px;height:${Math.round(height)}px` : '';
  const fluidFill = !exactFill && fluid && hasAspect ? `width:100%;max-width:${Math.round(Math.max(imgW, 1))}px;aspect-ratio:${Math.round(Math.max(imgW, 1))} / ${Math.round(Math.max(imgH, 1))}` : '';
  const dimStyle = exactFill || fluidFill || 'width:' + Math.round(Math.max(imgW, 1)) + 'px;height:' + Math.round(Math.max(imgH, 1)) + 'px';

  if (!visible) {
    return (
      <div ref={handleRef} class={'TguiImage' + (rounded ? ' TguiImage_rounded' : '')} style={dimStyle}>
        {lazyPreviewSrc ? <img class="TguiImage__thumb" src={lazyPreviewSrc} decoding="async" alt="" /> : <div class="TguiImage__placeholder" />}
      </div>
    );
  }

  if (error) {
    return (
      <div ref={handleRef} class={'TguiImage TguiImage_error' + (rounded ? ' TguiImage_rounded' : '')} style={dimStyle}>
        <div class="TguiImage__error" />
      </div>
    );
  }

  if (isEnabled('gram-ui:image', 'debug') && currentSrc) {
    imgLog.debug('[Image] render', imageLogId(image.id), 'currentSrc len:', currentSrc.length, 'loaded:', loaded, 'visible:', visible, 'src == original:', currentSrc === image.original?.url, 'src=' + srcW + 'x' + srcH, 'natural=' + (natural ? natural.w + 'x' + natural.h : 'null') + (naturalIsThumb ? ' (thumb)' : ''), 'dim=' + dimStyle);
  }

  const handleClick = () => {
    if (loaded && onOpenViewer) onOpenViewer(image.id);
  };

  return (
    <div
      ref={handleRef}
      class={'TguiImage' + (loaded ? ' TguiImage_loaded' : '') + (rounded ? ' TguiImage_rounded' : '')}
      style={dimStyle}
      onClick={handleClick}
    >
      {previewSrc ? (
        <img class="TguiImage__thumb" src={previewSrc} decoding="async" alt="" />
      ) : null}
      {currentSrc ? (
        <img
          class={'TguiImage__img' + (loaded ? ' TguiImage__img_loaded' : '')}
          src={currentSrc}
          decoding="async"
          alt=""
        />
      ) : !previewSrc ? (
        <div class="TguiImage__placeholder" />
      ) : null}
    </div>
  );
}

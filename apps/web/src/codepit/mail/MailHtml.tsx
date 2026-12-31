import { parseUrl } from "@codepit/shared/url";
import DOMPurify from "dompurify";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { externalUrl } from "../../components/files/office/links";
import { observeResize } from "../../lib/observeResize";

const FORBID_TAGS = [
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "audio",
  "video",
  "source",
  "dialog",
  "svg",
  "math",
];

const STYLE = `:root{color-scheme:light;background:#fff;color:#1a1a1a}
body{margin:0;padding:12px;font:14px/1.5 system-ui,sans-serif;overflow-wrap:break-word}
img{max-width:100%}img[src^="cid:"]{display:none}
blockquote{margin:0 0 0 8px;padding-left:8px;border-left:2px solid #ddd}`;

const clean = (html: string) =>
  DOMPurify.sanitize(html, { WHOLE_DOCUMENT: true, FORBID_TAGS, FORBID_ATTR: ["srcset", "ping"] });

/** Scripts never run: the sandbox has none and the policy loads nothing but what it names. */
const pageOf = (content: string, images: boolean) =>
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? " https: http:" : ""}; form-action 'none'; base-uri 'none'"><style>${STYLE}${images ? "" : 'img:not([src^="data:"]){visibility:hidden}'}</style>${content}`;

const loadsImages = (content: string) =>
  /<img[^>]+src=["']?https?:|url\(\s*["']?https?:|\sbackground=["']?https?:/i.test(content);

/** Newsletters are laid out for a window; this shrinks one until its width fits the panel. */
function fit(frame: HTMLIFrameElement, box: HTMLElement) {
  const root = frame.contentDocument?.documentElement;
  const room = box.clientWidth;
  if (root === undefined || room === 0) return;
  frame.style.width = `${room}px`;
  frame.style.height = "0";
  const width = Math.max(room, root.scrollWidth);
  frame.style.width = `${width}px`;
  const height = root.scrollHeight;
  const scale = room / width;
  frame.style.height = `${height}px`;
  frame.style.transform = `scale(${scale})`;
  box.style.height = `${Math.ceil(height * scale)}px`;
}

/** A message's own design, kept away from Codepit in a frame without scripts. */
export function MailHtml(props: {
  readonly html: string;
  readonly onWriteTo: (address: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [images, setImages] = useState(false);
  const content = clean(props.html);
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- follows the panel's width, which the user drags
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    let width = element.clientWidth;
    return observeResize(element, () => {
      if (element.clientWidth === width || frame.current === null) return;
      width = element.clientWidth;
      fit(frame.current, element);
    });
  }, []);

  return (
    <div className="flex flex-col gap-2">
      {!images && loadsImages(content) ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">
            Images are hidden, because loading them can tell the sender you read this.
          </span>
          <Button size="xs" variant="outline" onClick={() => setImages(true)}>
            Show images
          </Button>
        </div>
      ) : null}
      <div ref={box} className="overflow-hidden rounded-md border border-border bg-white">
        <iframe
          ref={frame}
          title="Email"
          srcDoc={pageOf(content, images)}
          sandbox="allow-same-origin"
          className="block origin-top-left border-0"
          onLoad={(event) => {
            const element = event.currentTarget;
            const doc = element.contentDocument;
            if (!doc?.body) return;
            const measure = () => box.current && fit(element, box.current);
            measure();
            doc.addEventListener("load", measure, true);
            // Where a link really goes, whatever its text says.
            for (const link of doc.querySelectorAll<HTMLElement>("a[href]")) {
              link.title = link.getAttribute("href") ?? "";
            }
            doc.onclick = (click) => {
              const { target } = click;
              const link =
                target instanceof doc.defaultView!.Element ? target.closest("a[href]") : null;
              if (!link) return;
              click.preventDefault();
              const url = externalUrl(link.getAttribute("href") ?? "");
              if (url === undefined || !click.isTrusted) return;
              if (url.startsWith("mailto:")) {
                props.onWriteTo(decodeURIComponent(parseUrl(url)?.pathname ?? ""));
              } else window.open(url, "_blank", "noopener,noreferrer");
            };
          }}
        />
      </div>
    </div>
  );
}

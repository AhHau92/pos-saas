"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { resizePhoto } from "@/lib/image-resize";
import { MAX_RECEIPTS_PER_EXPENSE, RECEIPT_MAX_SIDE } from "@/modules/expenses/client";

export type PickedPhoto = { key: string; blob: Blob; url: string };

/** Take a photo with the camera or choose one from the gallery; shows thumbnails. Photos are resized here. */
export function ReceiptPhotoPicker({
  photos,
  onChange,
  max = MAX_RECEIPTS_PER_EXPENSE,
  onError,
}: {
  photos: PickedPhoto[];
  onChange: (photos: PickedPhoto[]) => void;
  max?: number;
  onError?: (message: string) => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(photos);
  useEffect(() => {
    latest.current = photos;
  }, [photos]);
  // free the thumbnails when the form goes away
  useEffect(() => () => latest.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  async function add(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    const next = [...photos];
    try {
      for (const file of Array.from(files)) {
        if (next.length >= max) {
          onError?.(`At most ${max} photos`);
          break;
        }
        const blob = await resizePhoto(file, RECEIPT_MAX_SIDE);
        next.push({ key: `${Date.now()}-${Math.random()}`, blob, url: URL.createObjectURL(blob) });
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "This photo cannot be used");
    } finally {
      onChange(next);
      setBusy(false);
      if (camera.current) camera.current.value = "";
      if (gallery.current) gallery.current.value = "";
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => camera.current?.click()} loading={busy} disabled={photos.length >= max}>
          Take photo
        </Button>
        <Button variant="secondary" onClick={() => gallery.current?.click()} disabled={busy || photos.length >= max}>
          Choose photo
        </Button>
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void add(e.target.files)} />
        <input ref={gallery} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void add(e.target.files)} />
      </div>
      {photos.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-3">
          {photos.map((p) => (
            <div key={p.key} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt="Receipt" className="h-24 w-24 rounded-md border border-slate-200 object-cover" />
              <button
                type="button"
                className="absolute -right-2 -top-2 rounded-full border border-slate-200 bg-white px-1.5 text-xs text-slate-600 shadow hover:text-rose-600"
                onClick={() => {
                  URL.revokeObjectURL(p.url);
                  onChange(photos.filter((x) => x.key !== p.key));
                }}
                aria-label="Remove photo"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

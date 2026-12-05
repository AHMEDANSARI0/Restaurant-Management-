"use client";

import { useState } from "react";

/** 48.2 — dish photo pehle bucket mein jaati hai, phir path form mein bhar kar save hota hai. */
export function PhotoUploader({
  itemId,
  labels,
  disabled,
}: {
  itemId: string;
  labels: { choose: string; uploading: string; done: string; failed: string; tooMany: string; size: string; type: string };
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<"idle" | "uploading" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  const [path, setPath] = useState("");

  async function upload(file: File): Promise<void> {
    setStatus("uploading");
    setMessage("");

    const body = new FormData();
    body.set("file", file);
    body.set("itemId", itemId);

    try {
      const response = await fetch("/api/menu/photo", { method: "POST", body });
      const payload = (await response.json()) as { path?: string; error?: string };

      if (!response.ok || !payload.path) {
        const known: Record<string, string> = {
          too_many_photos: labels.tooMany,
          file_too_large: labels.size,
          unsupported_type: labels.type,
        };
        setStatus("error");
        setMessage(known[payload.error ?? ""] ?? labels.failed);
        return;
      }

      setPath(payload.path);
      setStatus("done");
    } catch {
      setStatus("error");
      setMessage(labels.failed);
    }
  }

  return (
    <div className="space-y-2">
      <input type="hidden" name="path" value={path} />
      <input
        type="file"
        name="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={disabled || status === "uploading"}
        className="block w-full text-sm"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
        }}
      />
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {status === "uploading"
          ? labels.uploading
          : status === "done"
            ? labels.done
            : status === "error"
              ? message
              : labels.choose}
      </p>
    </div>
  );
}

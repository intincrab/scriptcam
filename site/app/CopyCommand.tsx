'use client';

import { useState } from 'react';

export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard can be refused (insecure origin, permissions); the command stays selectable.
    }
  }

  return (
    <button type="button" className="cmd" onClick={copy} aria-label={`Copy ${command}`}>
      <code>{command}</code>
      <span className="cmd-hint" aria-live="polite">
        {copied ? 'copied' : 'copy'}
      </span>
    </button>
  );
}

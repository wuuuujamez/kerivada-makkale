export async function copyTextReliable(text: string): Promise<boolean> {
  // 1. Try modern Clipboard API
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (common in Android APK WebView)
    }
  }

  // 2. Fallback: hidden textarea + execCommand('copy')
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (ok) return true;
  } catch {
    // Fall through to native Share sheet if available
  }

  // 3. Last resort on mobile: native Android/iOS Share sheet
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({
        text,
        url: /^https?:\/\//i.test(text) ? text : undefined,
      });
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

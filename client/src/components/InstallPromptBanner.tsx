import { useEffect, useState } from 'react';
import { Bell, Download, Monitor, Smartphone, X } from 'lucide-react';
import {
  getNotificationPermission,
  isShortcutInstalled,
  requestJoinNotifications,
} from '../utils/notifications';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'kerivada_install_banner_dismissed';

export default function InstallPromptBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(() => isShortcutInstalled());
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');
  const [showGuide, setShowGuide] = useState(false);
  const [notifPermission, setNotifPermission] = useState(() => getNotificationPermission());

  useEffect(() => {
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;
    if (isStandalone) {
      setInstalled(true);
      return;
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
      requestJoinNotifications().then(setNotifPermission);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // If shortcut is installed and notifications aren't granted yet, keep banner visible for 1-tap enable
  const needsNotifPrompt = installed && notifPermission === 'default';
  if ((installed && !needsNotifPrompt) || (dismissed && !needsNotifPrompt)) return null;

  async function handleEnableNotifications() {
    const res = await requestJoinNotifications();
    setNotifPermission(res);
  }

  async function handleInstallClick() {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstalled(true);
      }
      setDeferredPrompt(null);
    } else {
      setShowGuide((g) => !g);
    }
  }

  function handleDismiss() {
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  }

  return (
    <div className="mb-5 rounded-xl border border-[#5865f2]/35 bg-[#5865f2]/10 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#5865f2] text-white">
            <Download className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-white sm:text-sm">
              {needsNotifPrompt
                ? 'Enable Join Notifications on This Device'
                : 'Add കേറിവാട മക്കളെ Shortcut to Your Mobile or PC'}
            </div>
            <div className="text-[11px] text-[#dbdee1]">
              {needsNotifPrompt
                ? 'Get instant notifications on your phone or PC whenever anyone joins your server.'
                : 'Create a 1-tap Home Screen or Desktop shortcut and get notified whenever friends join your server.'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
            <button
              type="button"
              onClick={handleEnableNotifications}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#23a55a] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#1e8e4c]"
            >
              <Bell className="h-3.5 w-3.5" />
              Enable Join Alerts
            </button>
          )}
          {!installed && (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#5865f2] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#4752c4]"
            >
              <Download className="h-3.5 w-3.5" />
              {deferredPrompt ? 'Install Shortcut' : 'How to Add Shortcut'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            className="rounded-lg p-1.5 text-[#949ba4] hover:bg-white/10 hover:text-white"
            title="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {showGuide && (
        <div className="mt-3 grid gap-2.5 border-t border-white/10 pt-3 text-xs text-[#dbdee1] sm:grid-cols-2">
          <div className="flex items-start gap-2 rounded-lg bg-[#1e1f22] p-2.5">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#5865f2]" />
            <div>
              <div className="font-semibold text-white">Mobile (Android / iPhone)</div>
              <div className="mt-0.5 text-[11px] text-[#949ba4]">
                Android Chrome: Tap <strong>⋮</strong> → <strong>Add to Home screen</strong>.<br />
                iPhone Safari: Tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2 rounded-lg bg-[#1e1f22] p-2.5">
            <Monitor className="mt-0.5 h-4 w-4 shrink-0 text-[#23a55a]" />
            <div>
              <div className="font-semibold text-white">PC / Laptop (Chrome / Edge)</div>
              <div className="mt-0.5 text-[11px] text-[#949ba4]">
                Click the <strong>Install</strong> icon in the address bar, or open <strong>⋮</strong> → <strong>Cast, save, and share</strong> → <strong>Create shortcut</strong>.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const keyText = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function createPushController({ request, notice, isAssistantSelected, onOpenSession }) {
  const button = document.getElementById('assistant-push');
  let pushKey, pushOn = false, pushBusy = false;

  const supported = () => !!(pushKey && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
  const subscription = async () => (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();

  function render() {
    const blocked = supported() && Notification.permission === 'denied';
    button.hidden = !isAssistantSelected() || !supported();
    button.textContent = blocked ? 'Notifications blocked in Settings' : pushOn ? 'Turn off question notifications' : 'Turn on question notifications';
    button.disabled = pushBusy || blocked;
  }

  async function sync(nextKey) {
    if (nextKey !== undefined) pushKey = nextKey;
    pushOn = false;
    if (supported()) {
      try {
        const sub = await subscription(), serverKey = sub?.options.applicationServerKey;
        if (sub && serverKey && keyText(serverKey) !== pushKey) await sub.unsubscribe();
        else if (sub) { await request('pushSubscribe', { subscription: sub.toJSON() }); pushOn = true; }
      } catch {}
    }
    render();
  }

  async function toggle(enable) {
    pushBusy = true; render();
    try {
      if (enable) {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') { notice('Notifications were not allowed (' + permission + '). Check Settings → Notifications → Pi Remote.'); return; }
        const registration = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
        const sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: Uint8Array.from(atob(pushKey.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
        });
        await request('pushSubscribe', { subscription: sub.toJSON() });
      } else {
        const sub = await subscription();
        if (sub) { await request('pushUnsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
      }
      pushOn = enable;
    } catch (error) { notice('Could not ' + (enable ? 'turn on' : 'turn off') + ' notifications: ' + error.message); }
    finally { pushBusy = false; render(); }
  }

  button.addEventListener('click', () => void toggle(!pushOn));
  navigator.serviceWorker?.addEventListener('message', event => {
    if (event.data?.type === 'openSession' && /^[a-f0-9]{64}$/.test(event.data.sessionId || '')) onOpenSession(event.data.sessionId);
  });

  return { sync, render, setKey(nextKey) { pushKey = nextKey; } };
}

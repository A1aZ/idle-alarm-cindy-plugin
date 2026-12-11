(() => {
  'use strict';

  // The host boots a classic script on its private scheme. Same-origin script
  // elements work without enabling module loading or relaxing its CSP.
  function load(file) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = file;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load ' + file));
      document.head.appendChild(script);
    });
  }

  const ready = (async () => {
    for (const module of ['config', 'state-machine', 'reconciler', 'controller']) {
      await load('/lib/' + module + '.js');
    }
    return globalThis.IdleAlarmController.start(cindy);
  })();
  ready.catch(error => console.error('Idle Alarm startup failed', error));

  // Subscribe synchronously, before the host can flush buffered task events.
  cindy.onHostMessage(msg => {
    ready.then(controller => controller.onHostMessage(msg)).catch(error => {
      if (msg.type === 'tool-call') return cindy.send({
        type: 'tool-result', callId: msg.callId, ok: false,
        errorCode: error.code ?? 'IDLE_ALARM_START_FAILED', message: error.message,
      });
      console.error('Idle Alarm host message failed', error);
    }).catch(error => console.error('Idle Alarm could not reply', error));
  });
})();

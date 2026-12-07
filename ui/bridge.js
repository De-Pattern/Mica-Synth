// Inside the mica plugin this stands in for the browser's audio engine: what the page would post to its AudioWorklet goes to the
// C++ engine, and the engine's picture comes back the same way. In a plain browser this file does nothing.
(function () {
  const J = window.__JUCE__, B = J && J.backend; if (!B || !J.initialisationData || !J.initialisationData.__juce__platform || !J.initialisationData.__juce__platform.length) return;
  const port = { onmessage: null, postMessage(m) { B.emitEvent('micaIn', m); } };
  B.addEventListener('micaOut', d => { if (d.type === 'viz') { if (port.onmessage) port.onmessage({ data: d }); } else if (window.micaHost) window.micaHost(d); });
  window.micaNative = { node: { port } };
})();

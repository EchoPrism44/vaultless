// Embeddable checkout widget. A merchant adds one script tag:
//
//   <script src="https://pay.example.com/embed.js"></script>
//
// then, after creating an invoice on their server (so the API key stays
// server-side) and getting back `checkout_url`, opens it in a modal:
//
//   CryptoGatewayCheckout.open({
//     checkoutUrl: invoice.checkout_url,
//     onPaid:    (inv) => { /* show success, refresh order */ },
//     onExpired: (inv) => { /* let them retry */ },
//     onClose:   ()    => { /* user dismissed */ },
//   });
//
// The checkout runs in a sandboxed iframe and posts status updates to the
// parent; this widget only listens for messages from the gateway's own origin.
(function () {
  if (window.CryptoGatewayCheckout) return; // already loaded

  var current = null; // { overlay, origin, handlers, onMessage }

  function close() {
    if (!current) return;
    window.removeEventListener("message", current.onMessage);
    current.overlay.remove();
    var cb = current.handlers.onClose;
    current = null;
    if (cb) try { cb(); } catch (e) { /* swallow merchant callback errors */ }
  }

  function open(opts) {
    opts = opts || {};
    if (!opts.checkoutUrl) throw new Error("CryptoGatewayCheckout.open needs { checkoutUrl }");
    if (current) close();

    var origin = new URL(opts.checkoutUrl, window.location.href).origin;

    var overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    setStyle(overlay, {
      position: "fixed", inset: "0", zIndex: "2147483647",
      background: "rgba(16,23,40,.66)", display: "flex",
      alignItems: "center", justifyContent: "center", padding: "16px",
    });
    overlay.addEventListener("click", function (e) { if (e.target === overlay) close(); });

    var frameWrap = document.createElement("div");
    setStyle(frameWrap, {
      position: "relative", width: "100%", maxWidth: "440px", height: "min(680px, 92vh)",
      borderRadius: "16px", overflow: "hidden", boxShadow: "0 24px 70px rgba(0,0,0,.5)",
      background: "#16233A",
    });

    var closeBtn = document.createElement("button");
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", "Close checkout");
    setStyle(closeBtn, {
      position: "absolute", top: "10px", right: "10px", zIndex: "2",
      width: "30px", height: "30px", borderRadius: "50%", border: "none",
      cursor: "pointer", color: "#fff", background: "rgba(0,0,0,.35)", font: "16px sans-serif",
    });
    closeBtn.addEventListener("click", close);

    var iframe = document.createElement("iframe");
    iframe.src = opts.checkoutUrl;
    iframe.allow = "clipboard-write";
    setStyle(iframe, { width: "100%", height: "100%", border: "0", display: "block" });

    frameWrap.appendChild(closeBtn);
    frameWrap.appendChild(iframe);
    overlay.appendChild(frameWrap);
    document.body.appendChild(overlay);

    var onMessage = function (ev) {
      if (ev.origin !== origin) return; // only trust the gateway's own origin
      var data = ev.data;
      if (!data || data.type !== "gateway:status") return;
      if (data.status === "paid" && opts.onPaid) safe(opts.onPaid, data);
      if (data.status === "expired" && opts.onExpired) safe(opts.onExpired, data);
    };
    window.addEventListener("message", onMessage);

    current = { overlay: overlay, origin: origin, handlers: opts, onMessage: onMessage };
    return { close: close };
  }

  function safe(fn, arg) { try { fn(arg); } catch (e) { /* merchant callback error */ } }
  function setStyle(el, s) { for (var k in s) el.style[k] = s[k]; }

  window.CryptoGatewayCheckout = { open: open, close: close };
})();

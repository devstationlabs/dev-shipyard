/*
 * DevStation plugin SDK, v1.
 *
 * Include it in your plugin's panel:
 *   <script src="https://console.devstation.online/plugins/sdk.js"></script>
 *
 * Your panel runs in a sandboxed frame inside DevStation. It talks to
 * DevStation through window.DevStation, never to the page or the wallet
 * directly. Every call returns a promise; a refused call rejects with the
 * reason. Numbers that do not fit a JS number (uint256 and friends) come back
 * as decimal strings, and may be passed in as decimal strings.
 *
 *   DevStation.context()                       -> { account, chainId, theme, plugin, permissions }
 *   DevStation.onContext(fn)                   called now and whenever the wallet or network changes
 *   DevStation.read({ chainId, address, abi, functionName, args })
 *   DevStation.balance({ chainId, address? })  -> wei as a decimal string
 *   DevStation.write({ chainId, address, abi, functionName, args, value })   "wallet"
 *                                              -> transaction hash, after the review screen
 *   DevStation.simulate({ chainId, address, abi, functionName, args, value })   "wallet"
 *                                              -> what the write would return, from the
 *                                                 connected wallet, without sending it
 *   DevStation.wait({ chainId, hash })         -> { status, blockNumber, contractAddress, logs }
 *   DevStation.writeFile(path, content)        "editor": lands in plugins/<your id>/<path>
 *   DevStation.print(text, status)             "terminal": info | success | warning | error
 *   DevStation.command(name, async (args, io) => { io.print("…") })        "terminal"
 *   DevStation.drip()                          "faucet": 1 test QIE for the connected wallet
 *                                              -> { ok, message, txHash }
 *   DevStation.open(url)                       opens an https page in a new tab
 */
(function () {
  "use strict";
  if (window.DevStation) return;
  var TAG = "devstation-plugin";
  var host = window.parent;
  var next = 0;
  var pending = {};
  var commands = {};
  var contextListeners = [];
  var lastContext = null;

  function post(message) {
    message.tag = TAG;
    host.postMessage(message, "*");
  }

  function call(method, params) {
    return new Promise(function (resolve, reject) {
      var id = ++next;
      pending[id] = { resolve: resolve, reject: reject };
      post({ kind: "request", id: id, method: method, params: params || {} });
    });
  }

  window.addEventListener("message", function (event) {
    if (event.source !== host) return;
    var m = event.data;
    if (!m || m.tag !== TAG) return;
    if (m.kind === "result" && pending[m.id]) {
      var p = pending[m.id];
      delete pending[m.id];
      if (m.error) p.reject(new Error(m.error));
      else p.resolve(m.result);
    } else if (m.kind === "context") {
      lastContext = m.context;
      contextListeners.forEach(function (fn) {
        try {
          fn(m.context);
        } catch (e) {
          console.error(e);
        }
      });
    } else if (m.kind === "command") {
      var handler = commands[m.name];
      var io = {
        print: function (text, status) {
          return call("terminal_print", { text: String(text), status: status || "info" });
        },
      };
      if (!handler) {
        call("command_done", {
          id: m.id,
          ok: false,
          error: "This plugin has no command " + m.name + ".",
        });
        return;
      }
      Promise.resolve()
        .then(function () {
          return handler(m.args || [], io);
        })
        .then(
          function () {
            call("command_done", { id: m.id, ok: true });
          },
          function (e) {
            call("command_done", { id: m.id, ok: false, error: (e && e.message) || String(e) });
          },
        );
    }
  });

  window.DevStation = {
    version: 1,
    context: function () {
      return call("devstation_context");
    },
    onContext: function (fn) {
      contextListeners.push(fn);
      if (lastContext) fn(lastContext);
    },
    read: function (o) {
      return call("chain_read", o);
    },
    balance: function (o) {
      return call("chain_balance", o);
    },
    write: function (o) {
      return call("wallet_write", o);
    },
    simulate: function (o) {
      return call("chain_simulate", o);
    },
    wait: function (o) {
      return call("chain_receipt", o);
    },
    writeFile: function (path, content) {
      return call("editor_write", { path: path, content: content });
    },
    print: function (text, status) {
      return call("terminal_print", { text: String(text), status: status || "info" });
    },
    command: function (name, handler) {
      commands[name] = handler;
    },
    drip: function () {
      return call("faucet_drip");
    },
    open: function (url) {
      return call("open_url", { url: url });
    },
    /** Format wei (a decimal string) with the given decimals. */
    format: function (wei, decimals, digits) {
      decimals = decimals == null ? 18 : decimals;
      digits = digits == null ? 4 : digits;
      var s = String(wei).replace(/^-/, "");
      var neg = String(wei).charAt(0) === "-";
      while (s.length <= decimals) s = "0" + s;
      var whole = s.slice(0, s.length - decimals) || "0";
      var frac = s
        .slice(s.length - decimals)
        .slice(0, digits)
        .replace(/0+$/, "");
      whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return (neg ? "-" : "") + whole + (frac ? "." + frac : "");
    },
    /** Parse "1.5" into wei (a decimal string) with the given decimals. */
    parse: function (amount, decimals) {
      decimals = decimals == null ? 18 : decimals;
      var m = String(amount)
        .trim()
        .match(/^(\d*)(?:\.(\d*))?$/);
      if (!m || (m[1] === "" && !m[2])) throw new Error("Not an amount: " + amount);
      var frac = (m[2] || "").slice(0, decimals);
      while (frac.length < decimals) frac += "0";
      var out = ((m[1] || "0") + frac).replace(/^0+(?=\d)/, "");
      return out;
    },
  };

  post({ kind: "ready" });
})();

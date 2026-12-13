import http from "node:http";
import type { AddressInfo } from "node:net";

export interface FixtureServerHandle {
  url: string;
  port: number;
  resetFlakyCounters: () => void;
  close: () => Promise<void>;
}

/**
 * Zero-dependency offline deterministic HTTP benchmark & test fixture server.
 * Bound to 127.0.0.1:0 (ephemeral port) for fast, parallel-safe CI and offline E2E validation.
 *
 * Routes:
 * - GET  /login                          Auth form with standard_user/secret_pass, locked_user, validation
 * - GET  /inventory                      Post-login catalog with cards, Add to cart, cart badge, sort <select>, checkbox, CRUD modal
 * - GET  /spa                            Dynamic SPA with delayed mount & zero data-testid (ARIA-first stress test)
 * - GET  /broken-locator?v=1|2           Deterministic selector drift scenario for self-healing verification
 * - GET  /failure-modes/strict-ambiguous Duplicate elements triggering strict mode violation
 * - GET  /failure-modes/http-500         HTTP 500 server error (must BLOCK self-repair)
 * - GET  /failure-modes/app-bug          Wrong rendered total $999.00 vs $29.99 (must BLOCK self-repair)
 * - GET  /failure-modes/obscured         Overlay intercepting pointer events (ACTIONABILITY_ERROR)
 * - GET  /failure-modes/flaky            Fails first N requests then 200 OK (FLAKY_TRANSIENT)
 */
export async function createFixtureServer(port = 0): Promise<FixtureServerHandle> {
  const flakyHits = new Map<string, number>();

  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = parsed.pathname;

    if (pathname === "/" || pathname === "/login") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(LOGIN_HTML);
      return;
    }

    if (pathname === "/inventory") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(INVENTORY_HTML);
      return;
    }

    if (pathname === "/spa") {
      const delayMs = Number.parseInt(parsed.searchParams.get("delayMs") || "50", 10);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(buildSpaHtml(Number.isFinite(delayMs) ? delayMs : 50));
      return;
    }

    if (pathname === "/broken-locator") {
      const version = parsed.searchParams.get("v") || "1";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(buildBrokenLocatorHtml(version));
      return;
    }

    if (pathname === "/failure-modes/strict-ambiguous") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body>
        <h1>Ambiguous Page</h1>
        <button data-test="action">Save Draft</button>
        <button data-test="action">Save Final</button>
      </body></html>`);
      return;
    }

    if (pathname === "/failure-modes/http-500") {
      res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><h1>500 Internal Server Error</h1><p role="alert">Database connection failed</p></body></html>`);
      return;
    }

    if (pathname === "/failure-modes/app-bug") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body>
        <h1>Order Summary</h1>
        <div data-test="order-total">$999.00</div>
      </body></html>`);
      return;
    }

    if (pathname === "/failure-modes/obscured") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body>
        <button data-test="covered-btn" style="position:relative;z-index:1;">Submit</button>
        <div data-test="overlay" style="position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:999;">Loading overlay</div>
      </body></html>`);
      return;
    }

    if (pathname === "/failure-modes/flaky") {
      const key = parsed.searchParams.get("id") || "default";
      const failCount = Number.parseInt(parsed.searchParams.get("failCount") || "1", 10);
      const hits = (flakyHits.get(key) || 0) + 1;
      flakyHits.set(key, hits);
      if (hits <= failCount) {
        res.writeHead(503, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><body><h1>Temporary 503</h1></body></html>`);
      } else {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><body><h1>Recovered</h1><p data-test="status">OK</p></body></html>`);
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });

  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    resetFlakyCounters: () => flakyHits.clear(),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const LOGIN_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Sentinel Demo Login</title></head>
<body>
  <main>
    <h1>Sign In</h1>
    <form id="login-form">
      <label for="username">Username</label>
      <input id="username" name="user-name" data-test="username" placeholder="Username" type="text" />
      <label for="password">Password</label>
      <input id="password" name="password" data-test="password" placeholder="Password" type="password" />
      <button id="login-button" data-test="login-button" type="submit">Login</button>
    </form>
    <div id="error-box" role="alert" data-test="error" style="display:none;color:red;"></div>
  </main>
  <script>
    document.getElementById('login-form').addEventListener('submit', function(e) {
      e.preventDefault();
      var u = document.getElementById('username').value.trim();
      var p = document.getElementById('password').value.trim();
      var err = document.getElementById('error-box');
      if (!u) {
        err.textContent = 'Username is required';
        err.style.display = 'block';
        return;
      }
      if (u === 'locked_user') {
        err.textContent = 'Sorry, this user has been locked out.';
        err.style.display = 'block';
        return;
      }
      if (u === 'standard_user' && p === 'secret_sauce') {
        document.cookie = 'sentinel_session=authenticated; path=/';
        window.location.href = '/inventory';
        return;
      }
      err.textContent = 'Invalid username or password';
      err.style.display = 'block';
    });
  </script>
</body>
</html>`;

const INVENTORY_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Sentinel Demo Inventory</title></head>
<body>
  <header>
    <h1 data-test="title">Products</h1>
    <div data-test="cart-link">Cart: <span data-test="cart-badge">0</span></div>
  </header>
  <section aria-label="Filters">
    <label for="sort-select">Sort by</label>
    <select id="sort-select" data-test="product-sort">
      <option value="az">Name (A to Z)</option>
      <option value="za">Name (Z to A)</option>
      <option value="lohi">Price (low to high)</option>
    </select>
    <label><input id="in-stock-only" type="checkbox" data-test="in-stock" /> In stock only</label>
    <button id="new-item-btn" data-test="new-item-btn" type="button">Add Product</button>
  </section>
  <ul id="product-list" role="list">
    <li role="listitem" data-item="backpack">
      <h2>Sauce Labs Backpack</h2>
      <span>$29.99</span>
      <button type="button" class="add-cart" data-test="add-to-cart-backpack">Add to cart</button>
    </li>
    <li role="listitem" data-item="bike-light">
      <h2>Sauce Labs Bike Light</h2>
      <span>$9.99</span>
      <button type="button" class="add-cart" data-test="add-to-cart-bike-light">Add to cart</button>
    </li>
  </ul>
  <div id="create-modal" role="dialog" aria-label="Create Product" style="display:none;">
    <label for="new-product-name">Product Name</label>
    <input id="new-product-name" data-test="new-product-name" type="text" />
    <button id="save-product-btn" data-test="save-product-btn" type="button">Save Product</button>
  </div>
  <div id="toast" role="alert" data-test="toast" style="display:none;"></div>
  <script>
    var cartCount = 0;
    document.querySelectorAll('.add-cart').forEach(function(btn) {
      btn.addEventListener('click', function() {
        cartCount += 1;
        document.querySelector('[data-test="cart-badge"]').textContent = String(cartCount);
        btn.textContent = 'Remove';
      });
    });
    document.getElementById('new-item-btn').addEventListener('click', function() {
      document.getElementById('create-modal').style.display = 'block';
    });
    document.getElementById('save-product-btn').addEventListener('click', function() {
      var name = document.getElementById('new-product-name').value.trim();
      if (name) {
        var li = document.createElement('li');
        li.setAttribute('role', 'listitem');
        li.innerHTML = '<h2>' + name + '</h2><button type="button" class="add-cart">Add to cart</button>';
        document.getElementById('product-list').appendChild(li);
        document.getElementById('create-modal').style.display = 'none';
        var toast = document.getElementById('toast');
        toast.textContent = 'Product created: ' + name;
        toast.style.display = 'block';
      }
    });
  </script>
</body>
</html>`;

function buildSpaHtml(delayMs: number): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Sentinel Dynamic SPA</title></head>
<body>
  <div id="app">Loading...</div>
  <script>
    setTimeout(function() {
      document.getElementById('app').innerHTML =
        '<main>' +
          '<h1>Workspace Settings</h1>' +
          '<label for="ws-name">Workspace Name</label>' +
          '<input id="ws-name" type="text" placeholder="Enter workspace name" />' +
          '<button id="save-ws" type="button">Save Changes</button>' +
          '<div id="spa-status" role="status"></div>' +
        '</main>';
      document.getElementById('save-ws').addEventListener('click', function() {
        var val = document.getElementById('ws-name').value;
        document.getElementById('spa-status').textContent = 'Saved: ' + val;
      });
    }, ${delayMs});
  </script>
</body>
</html>`;
}

function buildBrokenLocatorHtml(version: string): string {
  const attr = version === "2" ? 'data-test="checkout-submit"' : 'data-test="submit-order"';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Checkout</title></head>
<body>
  <h1>Checkout</h1>
  <button id="submit-btn" ${attr} aria-label="Submit Order" type="button">Submit Order</button>
  <div id="result" role="status" data-test="order-status"></div>
  <script>
    document.getElementById('submit-btn').addEventListener('click', function() {
      document.getElementById('result').textContent = 'Order Confirmed';
    });
  </script>
</body>
</html>`;
}

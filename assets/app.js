/* Texas Rainbow News (TRN) subscriptions – front end.
   Talks to the Google Apps Script backend (config.endpoint).
   With no endpoint set, runs in demo mode so the page can be previewed. */
(function () {
  "use strict";

  var C = window.TRN_CONFIG || {};
  var DEMO = !C.endpoint;
  var CURRENCY = C.currency || "USD";
  var PRICE = Number(C.price || 8);
  var NEWS = C.newsletterName || "Texas Rainbow News";
  var TYPES = C.subscriberTypes || [];
  var uid = 0;

  // ---------- helpers ----------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) {
    n = Number(n || 0);
    return n.toLocaleString("en-US", { style: "currency", currency: CURRENCY, minimumFractionDigits: n % 1 ? 2 : 0 });
  }
  function moneyExact(n) { return Number(n || 0).toLocaleString("en-US", { style: "currency", currency: CURRENCY }); }
  function typeById(id) { return TYPES.filter(function (t) { return t.id === id; })[0] || null; }
  function onlineAvailable() { return DEMO || !!C.zeffyUrl; }
  function fmtPhone(v) {
    var d = String(v || "").replace(/\D/g, "");
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    return d.length === 10 ? d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6) : String(v || "").trim();
  }

  function api(action, payload) {
    var body = Object.assign({ action: action }, payload || {});
    if (DEMO) {
      return new Promise(function (resolve) {
        setTimeout(function () {
          var ref = "TRN-" + Math.random().toString(36).slice(2, 8).toUpperCase().replace(/[01OI]/g, "7");
          resolve({ ok: true, ref: ref, total: body.subscribers.length * PRICE, status: body.method === "check" ? "Awaiting check" : "Awaiting payment" });
        }, 400);
      });
    }
    // text/plain keeps this a "simple" request, so Apps Script doesn't need CORS preflight.
    return fetch(C.endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (!res.ok) throw new Error(res.error || "Something went wrong.");
      return res;
    });
  }

  function footer() {
    var el = $("#footer");
    if (!el) return;
    el.innerHTML =
      "<p>" + esc(C.orgFullName || C.orgName) + "</p>" +
      (C.contactEmail ? "<p>Email changes and questions: " + contactLink((C.contactName ? C.contactName + ", " : "") + C.contactEmail) + "</p>" : "") +
      '<p><a href="' + esc(C.mainSite) + '">Visit the main Texas IORG site</a></p>';
    var link = $("#main-site-link");
    if (link && C.mainSite) link.href = C.mainSite;
    var ed = $("#edition-date");
    if (ed) ed.textContent = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  }

  function demoBanner() {
    if (!DEMO) return;
    var el = $("#demo-banner");
    if (el) el.innerHTML = '<div class="notice warn"><p><strong>Demo mode.</strong> No backend is set in config.js, so sign-ups are not saved and payment is simulated.</p></div>';
  }

  // ---------- form pieces ----------
  function star(req) { return req ? ' <span class="req" aria-hidden="true">*</span>' : ""; }

  function input(name, label, type, o) {
    o = o || {};
    var id = "f-" + name;
    return '<div class="' + (o.cls || "") + '"' + (o.wrapAttr || "") + '><label for="' + id + '">' + esc(label) + star(o.required) +
      (o.hint ? ' <span class="hint">' + esc(o.hint) + "</span>" : "") + "</label>" +
      '<input id="' + id + '" type="' + type + '" name="' + name + '" data-k="' + (o.k || name) + '"' +
      (o.required ? " required" : "") + (o.autocomplete ? ' autocomplete="' + o.autocomplete + '"' : "") +
      (o.value ? ' value="' + esc(o.value) + '"' : "") + (o.extra || "") + "></div>";
  }

  function assemblyOptions() {
    var groups = C.assemblies || {};
    return Object.keys(groups).map(function (area) {
      return '<optgroup label="' + esc(area) + '">' + groups[area].map(function (n) {
        return '<option value="' + esc(n) + '">' + esc(n) + "</option>";
      }).join("") + "</optgroup>";
    }).join("") + '<option value="__other">Other (pledge group, out of state, type it in)</option>';
  }

  function stepHead(n, title) {
    return '<div class="step-head"><p class="kicker">Section ' + "ABCDEF".charAt(n - 1) + "</p><h2>" + esc(title) + "</h2></div>";
  }

  function subscriberHtml(first) {
    var p = "s" + (++uid) + "_";
    var typeOpts = TYPES.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.label) + "</option>"; }).join("");

    return '<section class="attendee subscriber" data-p="' + p + '">' +
      '<div class="attendee-head"><h3>Subscriber <span class="num"></span></h3>' +
        '<button type="button" class="btn link remove" hidden>Remove</button></div>' +
      (first ? '<label class="choice self-box"><input type="checkbox" class="self"> <span>This subscription is for me (copy my name and email from step 1)</span></label>' : "") +
      '<div class="grid">' +
        '<div class="full"><label for="f-' + p + 'type">Subscribing as' + star(true) + "</label>" +
          '<select id="f-' + p + 'type" name="' + p + 'type" data-k="type" required><option value="">Choose…</option>' + typeOpts + "</select></div>" +
        input(p + "firstName", "First name", "text", { k: "firstName", required: true }) +
        input(p + "lastName", "Last name", "text", { k: "lastName", required: true }) +
        '<div class="full asm-wrap"><label for="f-' + p + 'assembly">Assembly<span class="asm-star">' + star(true) + "</span>" +
          '<span class="hint asm-opt" hidden> (optional)</span></label>' +
          '<select id="f-' + p + 'assembly" name="' + p + 'assembly" data-k="assembly"><option value="">Choose the assembly…</option>' + assemblyOptions() + "</select>" +
          '<input type="text" class="title-other asm-other" data-k="assemblyOther" name="' + p + 'assemblyOther" placeholder="Assembly or group" hidden aria-label="Assembly, other"></div>' +
        input(p + "email", "Email", "email", { k: "email", required: true, cls: "full", hint: "(the TRN is sent here)", extra: ' autocomplete="off"' }) +
      "</div></section>";
  }

  // The year a new subscription paid today runs through (December 31 of that year).
  function coverYear() {
    var d = new Date(), y = d.getFullYear();
    var md = String(C.nextYearFrom || "").split("-").map(Number);
    if (md.length === 2 && (d.getMonth() + 1 > md[0] || (d.getMonth() + 1 === md[0] && d.getDate() >= md[1]))) y += 1;
    return y;
  }

  function contactLink(text) {
    if (!C.contactEmail) return "";
    return '<a href="mailto:' + esc(C.contactEmail) + (C.contactSubject ? "?subject=" + encodeURIComponent(C.contactSubject) : "") + '">' + esc(text || C.contactName || C.contactEmail) + "</a>";
  }

  function introHtml() {
    var y = coverYear();
    var issues = C.issuesPerYear || 4;
    var dl = (C.deadlines || []).map(function (d) {
      return "<dt>" + esc(d.who) + "</dt><dd>Due by <strong>" + esc(d.when) + "</strong>" + (d.note ? ", " + esc(d.note) : "") + "</dd>";
    }).join("");
    return '<section class="front">' +
      '<article class="lead">' +
        '<p class="kicker">Now taking subscriptions for ' + y + "</p>" +
        '<h2 class="headline">Board members, Rainbow Girls and Pledge Girls need the TRN</h2>' +
        '<p class="deck">The ' + esc(NEWS) + " is the newsletter of the Grand Assembly of Texas: " + issues +
          " electronic issues a year for " + esc(money(PRICE)) + " per subscriber.</p>" +
        '<div class="cols">' +
          "<p>Every board member, Rainbow Girl and Pledge Girl in Texas needs a current subscription, and adult supporters are welcome too. " +
            "Board members need theirs before the Advisory Board paperwork can be approved.</p>" +
          "<p><strong>Families</strong> use one email address for everyone and list each member with their role. Each person listed is " + esc(money(PRICE)) + ". " +
            "A Board Chairman can send a whole board or assembly on one form.</p>" +
          "<p>Subscriptions run January through December and end on December 31. Payments made from September on count toward the next year.</p>" +
        "</div>" +
        (dl ? '<h3 class="deadlines-head">Deadlines</h3><dl class="deadlines">' + dl + "</dl>" : "") +
      "</article>" +
      '<aside class="ratecard" aria-label="Subscription rates">' +
        '<p class="kicker">Rate card</p>' +
        '<p class="price">' + esc(money(PRICE)) + "</p>" +
        '<p class="per">per subscriber</p>' +
        "<dl>" +
          "<dt>Includes</dt><dd>" + issues + " issues by email</dd>" +
          "<dt>Good through</dt><dd>December 31, " + y + "</dd>" +
          "<dt>Payment</dt><dd>" + (onlineAvailable() ? "Online, or by check to the Grand Assembly of Texas" : "By check to the Grand Assembly of Texas") + "</dd>" +
          (C.contactEmail ? "<dt>Questions and email changes</dt><dd>" + contactLink() + "</dd>" : "") +
        "</dl>" +
      "</aside>" +
    "</section>";
  }

  function formHtml() {
    var max = C.maxSubscribers || 40;
    return '<form id="trn-form" class="sheet" novalidate>' +
      '<fieldset class="step">' + stepHead(1, "Your contact information") +
        '<p class="step-note">The confirmation and receipt go to this email. Signing up a whole board or assembly? Use your own name here and add each person in step 2.</p>' +
        '<div class="grid">' +
          input("firstName", "First name", "text", { required: true, autocomplete: "given-name" }) +
          input("lastName", "Last name", "text", { required: true, autocomplete: "family-name" }) +
          input("email", "Email", "email", { required: true, cls: "full", autocomplete: "email" }) +
        "</div>" +
        '<div class="hp" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>' +
      "</fieldset>" +
      '<fieldset class="step">' + stepHead(2, "Who is subscribing") +
        '<p class="step-note">' + esc(money(PRICE)) + " each. Add up to " + max + " people. For a family, list every member with their role and use the same email for each.</p>" +
        '<div id="subs">' + subscriberHtml(true) + "</div>" +
        '<button type="button" class="btn secondary" id="add-sub">Add another subscriber</button>' +
      "</fieldset>" +
      '<fieldset class="step">' + stepHead(3, "Payment") +
        '<div id="method-box">' +
          (onlineAvailable()
            ? '<label class="choice"><input type="radio" name="method" value="online" checked> <span><strong>Online</strong> on Zeffy, with a debit or credit card, Apple Pay, Google Pay or bank transfer</span></label>' +
              '<label class="choice"><input type="radio" name="method" value="check"> <span><strong>By check</strong>, mailed to the Grand Assembly. Subscriptions start when the check arrives.</span></label>'
            : '<input type="hidden" name="method" value="check"><p>Payment is by check, mailed to the Grand Assembly. Subscriptions start when the check arrives.</p>') +
        "</div>" +
        '<div class="grid">' +
          '<div class="full"><label for="f-notes">Anything we should know? <span class="hint">(optional)</span></label><textarea id="f-notes" name="notes"></textarea></div>' +
        "</div>" +
      "</fieldset>" +
      '<div class="receipt" id="receipt"></div>' +
      '<div class="form-actions"><div id="form-error" aria-live="assertive"></div>' +
        '<button type="submit" class="btn" id="submit-btn">Subscribe</button></div>' +
    "</form>";
  }

  // ---------- behavior ----------
  function syncCard(card) {
    var t = typeById($("[data-k=type]", card).value);
    var aw = $(".asm-wrap", card), asel = $("[data-k=assembly]", card), aother = $("[data-k=assemblyOther]", card);
    var optional = !!(t && t.assemblyOptional);
    asel.required = !optional;
    $(".asm-star", aw).hidden = optional;
    $(".asm-opt", aw).hidden = !optional;
    aother.hidden = asel.value !== "__other";
    aother.required = !aother.hidden;

    var emailHint = $("label[for='f-" + card.getAttribute("data-p") + "email'] .hint", card);
    if (emailHint) emailHint.textContent = t && t.minor ? "(the TRN is sent here; a parent's or the family email is fine)" : "(the TRN is sent here; families use one email)";
  }

  function renumber() {
    var cards = $all(".subscriber");
    cards.forEach(function (c, i) {
      $(".num", c).textContent = cards.length > 1 ? String(i + 1) : "";
      $(".remove", c).hidden = cards.length === 1;
    });
    $("#add-sub").hidden = cards.length >= (C.maxSubscribers || 40);
    updateReceipt();
  }

  function cardName(card) {
    var f = $("[data-k=firstName]", card).value.trim(), l = $("[data-k=lastName]", card).value.trim();
    return (f + " " + l).trim();
  }

  function updateReceipt() {
    var cards = $all(".subscriber");
    var total = cards.length * PRICE;
    var lines = cards.map(function (c, i) {
      var t = typeById($("[data-k=type]", c).value);
      var name = cardName(c) || "Subscriber " + (i + 1);
      return "<li><span>" + esc(name) + (t ? ' <span class="hint">' + esc(t.label) + "</span>" : "") + "</span><span>" + esc(money(PRICE)) + "</span></li>";
    }).join("");
    $("#receipt").innerHTML = "<h3>" + esc(NEWS) + "</h3><ul>" + lines + "</ul>" +
      '<div class="total"><span>Total</span><span>' + esc(moneyExact(total)) + "</span></div>";
    $("#submit-btn").textContent = "Subscribe" + (cards.length > 1 ? " " + cards.length + " people" : "") + ", " + moneyExact(total);
  }

  function copySelf(card) {
    var form = $("#trn-form");
    ["firstName", "lastName", "email"].forEach(function (k) {
      $("[data-k=" + k + "]", card).value = form.elements[k].value;
    });
    updateReceipt();
  }

  function wire() {
    var form = $("#trn-form"), box = $("#subs");
    renumber();
    $all(".subscriber").forEach(syncCard);

    box.addEventListener("change", function (e) {
      var card = e.target.closest(".subscriber");
      if (!card) return;
      if (e.target.classList.contains("self")) {
        if (e.target.checked) copySelf(card);
        return;
      }
      syncCard(card);
      updateReceipt();
    });
    box.addEventListener("input", function (e) {
      var card = e.target.closest(".subscriber");
      if (card && /firstName|lastName/.test(e.target.getAttribute("data-k") || "")) updateReceipt();
    });
    box.addEventListener("click", function (e) {
      if (!e.target.classList.contains("remove")) return;
      e.target.closest(".subscriber").remove();
      renumber();
    });
    $("#add-sub").addEventListener("click", function () {
      var cards = $all(".subscriber");
      var last = cards[cards.length - 1];
      box.insertAdjacentHTML("beforeend", subscriberHtml(false));
      var card = $all(".subscriber").pop();
      // Most group sign-ups are one assembly: carry the type and assembly forward.
      if (last) {
        ["type", "assembly", "assemblyOther"].forEach(function (k) {
          var from = $("[data-k=" + k + "]", last), to = $("[data-k=" + k + "]", card);
          if (from && to) { syncCard(card); to.value = from.value; }
        });
      }
      syncCard(card);
      renumber();
      $("[data-k=type]", card).focus();
    });
    // Keep a "for me" card in step with step 1.
    ["firstName", "lastName", "email"].forEach(function (k) {
      form.elements[k].addEventListener("input", function () {
        var self = $(".self", box);
        if (self && self.checked) copySelf(self.closest(".subscriber"));
      });
    });
    form.addEventListener("focusout", function (e) {
      if (e.target.type === "tel" && e.target.value) e.target.value = fmtPhone(e.target.value);
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var err = $("#form-error");
      err.innerHTML = "";
      var bad = $all("input, select, textarea", form).filter(function (el) {
        return !el.closest("[hidden]") && !el.hidden && !el.checkValidity();
      })[0];
      if (bad) {
        err.innerHTML = '<div class="notice error"><p>Please fill in the highlighted fields.</p></div>';
        bad.reportValidity();
        bad.focus();
        return;
      }
      var data = collect();
      var btn = $("#submit-btn");
      btn.disabled = true;
      btn.textContent = "Saving…";
      api("subscribe", data).then(function (res) {
        done(data, res);
      }).catch(function (ex) {
        err.innerHTML = '<div class="notice error"><p>' + esc(ex.message) + "</p></div>";
        btn.disabled = false;
        updateReceipt();
      });
    });
  }

  function collect() {
    var form = $("#trn-form");
    var v = function (el) { return el ? String(el.value || "").trim() : ""; };
    var subs = $all(".subscriber").map(function (card) {
      var g = function (k) { return v($("[data-k=" + k + "]", card)); };
      var t = typeById(g("type"));
      var asm = g("assembly") === "__other" ? g("assemblyOther") : g("assembly");
      return {
        type: g("type"), typeLabel: t ? t.label : "", firstName: g("firstName"), lastName: g("lastName"),
        assembly: asm, email: g("email")
      };
    });
    var m = form.querySelector("[name=method]:checked") || form.querySelector("[name=method]");
    return {
      purchaser: { firstName: v(form.elements.firstName), lastName: v(form.elements.lastName), email: v(form.elements.email) },
      subscribers: subs,
      method: m ? m.value : "check",
      notes: v(form.elements.notes),
      website: v(form.elements.website)
    };
  }

  // ---------- after sign-up ----------
  function confirmation(data, res, headline, extra) {
    var n = data.subscribers.length;
    var lines = data.subscribers.map(function (s) {
      return "<li><span>" + esc(s.firstName + " " + s.lastName) + ' <span class="hint">' + esc(s.typeLabel) + "</span></span><span>" + esc(money(PRICE)) + "</span></li>";
    }).join("");
    return '<article class="slip">' +
        '<p class="kicker">' + n + " " + (n === 1 ? "subscriber" : "subscribers") + " · " + esc(NEWS) + "</p>" +
        "<h1>" + esc(headline) + "</h1>" +
        '<div class="refbox"><span>Confirmation number</span><span class="ref">' + esc(res.ref) + "</span></div>" +
        '<p class="muted">A confirmation email is on its way to ' + esc(data.purchaser.email) + ".</p>" +
      "</article>" +
      (extra || "") +
      '<div class="panel"><div class="receipt"><h3>' + esc(NEWS) + "</h3><ul>" + lines + "</ul>" +
        '<div class="total"><span>Total</span><span>' + esc(moneyExact(res.total)) + "</span></div></div>" +
        '<div class="panel-actions"><button type="button" class="btn secondary" onclick="window.print()">Print this page</button>' +
        '<a href="index.html">Sign up someone else</a></div></div>';
  }

  function done(data, res) {
    var app = $("#app");
    if (typeof res.total !== "number") res.total = data.subscribers.length * PRICE;
    window.scrollTo(0, 0);
    if (data.method === "check") {
      var ch = C.check || {};
      app.innerHTML = confirmation(data, res, "Almost done: mail your check",
        '<div class="panel"><h2>Mail your check</h2>' +
          "<p>Make a check for <strong>" + moneyExact(res.total) + "</strong> payable to <strong>" + esc(ch.payableTo || "") + "</strong>.</p>" +
          (res.checkMailTo ? '<p class="pre">' + esc(res.checkMailTo) + "</p>" : "<p>The mailing address is in your confirmation email.</p>") +
          "<p>Write <strong>" + esc(res.ref) + "</strong> on the memo line. The subscriptions start when the check arrives, and we'll email a receipt then.</p>" +
        "</div>");
      return;
    }
    var tipPct = C.zeffyTipPercent == null ? 5 : C.zeffyTipPercent;
    var tip = Math.ceil(res.total * tipPct) / 100;
    app.innerHTML = confirmation(data, res, "Saved. One more step: pay " + moneyExact(res.total),
      '<div class="panel"><h2>Pay ' + moneyExact(res.total) + " on Zeffy</h2>" +
        '<ol class="pay-steps">' +
          "<li>Select <strong>Pay on Zeffy</strong>. It opens in a new tab.</li>" +
          "<li>Enter <strong>" + moneyExact(res.total) + "</strong> as the amount.</li>" +
          '<li>When asked for your confirmation number, enter <span class="ref">' + esc(res.ref) + "</span> " +
            '<button type="button" class="btn link" id="copy-ref">Copy</button></li>' +
        "</ol>" +
        '<div class="tip-callout"><p class="tip-head">Please read: the Zeffy tip</p>' +
          "<p>Check the tip before you pay. Zeffy doesn't charge us fees; it pays the card fees itself and asks for an <strong>optional tip</strong>, " +
          "starting at 17%. About " + tipPct + "% covers the fees, which is <strong>" + moneyExact(tip) + "</strong> on your total. " +
          "To use that, open the tip drop-down, choose <strong>Other</strong> and enter <strong>" + moneyExact(tip).replace("$", "") + "</strong>. " +
          "To skip the tip, choose Other and enter <strong>0</strong>.</p></div>" +
        '<div id="pay-status"></div>' +
        '<p><a class="btn" id="zeffy-go" href="' + esc(C.zeffyUrl || "#") + '" target="_blank" rel="noopener">Pay on Zeffy</a></p>' +
        '<p class="muted">A different email or card on Zeffy is fine; your confirmation number links the payment. ' +
          "Within about 15 minutes of paying, the subscriptions start and a receipt goes to " + esc(data.purchaser.email) + ". These steps are in your confirmation email too.</p>" +
      "</div>");
    $("#copy-ref").addEventListener("click", function () {
      var b = this;
      try { navigator.clipboard.writeText(res.ref).then(function () { b.textContent = "Copied"; }); } catch (e) { b.textContent = res.ref; }
    });
    if (DEMO && !C.zeffyUrl) {
      $("#zeffy-go").addEventListener("click", function (e) {
        e.preventDefault();
        $("#pay-status").innerHTML = '<div class="notice warn"><p>Demo mode: no Zeffy form is set, so nothing opens.</p></div>';
      });
    }
  }

  function render() {
    footer();
    demoBanner();
    $("#app").innerHTML = introHtml() + formHtml();
    wire();
  }

  window.TRN = { render: render };
})();

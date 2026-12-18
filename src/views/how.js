export async function renderHow(root) {
  root.innerHTML = `
  <section class="wrap section narrow-wide">
    <div class="page-head">
      <div class="eyebrow">HOW IT WORKS · PROTOCOL</div>
      <h1>Send the link. Their money stays locked until it’s in their hands.</h1>
      <p>Vouch turns a Fiber hold invoice into consumer escrow for digital trade and commerce on social platforms. The buyer’s money is encumbered in the paying channel — not sent to the seller — and only the buyer’s secret releases it, after the item is in their hands. If the seller ghosts, the hold is cancelled at the deadline and the seller’s bond is keysent to the demo payer node.</p>
    </div>

    <div class="proto-diagram">
      <div class="proto-col">
        <div class="proto-kicker">BUYER BROWSER</div>
        <div class="proto-box strong"><span class="mono">R · 32 random bytes</span><small>generated at acceptance; lives only on the buyer’s device</small></div>
        <div class="proto-arrow">↓ SHA-256</div>
        <div class="proto-box"><span class="mono">H = SHA-256(R)</span><small>sent to the gateway to issue the hold invoice</small></div>
        <div class="proto-box"><span class="mono">Pay hold invoice</span><small>funds locked as a TLC in the paying channel (demo wallet node for demo payments)</small></div>
        <div class="proto-box good"><span class="mono">Reveal R at handover</span><small>only after inspecting the item / delivery</small></div>
      </div>
      <div class="proto-col">
        <div class="proto-kicker">FIBER · CKB PUDGE TESTNET</div>
        <div class="proto-box"><span class="mono">new_invoice(H, sha256, hold)</span><small>real FNN v0.10.1 hold invoice, amount in Fibt; final_expiry_delta = delivery window + 10 min (bounds 160 min–14 days)</small></div>
        <div class="proto-arrow">↓ buyer pays</div>
        <div class="proto-box warn"><span class="mono">get_invoice → Received</span><small>held TLC in the paying channel · seller spendable balance unchanged</small></div>
        <div class="proto-arrow">↓ reveal R</div>
        <div class="proto-box good"><span class="mono">settle_invoice(H, R) → Paid</span><small>funds move atomically to the seller on buyer confirmation</small></div>
        <div class="proto-box slash"><span class="mono">cancel_invoice(H) → Cancelled</span><small>deadline missed · payment Failed / InvoiceCancelled · no reverse payment</small></div>
        <div class="proto-box slash"><span class="mono">final_expiry_delta backstop</span><small>if the service is offline past final expiry, FNN returns the TLC by protocol expiry</small></div>
        <div class="proto-box"><span class="mono">keysend bond payout</span><small>seller node → demo payer node when the seller ghosts</small></div>
      </div>
      <div class="proto-col">
        <div class="proto-kicker">SELLER DESK · GATEWAY</div>
        <div class="proto-box"><span class="mono">Photos + share link / handover QR</span><small>up to 3 photos are compressed in the browser; seller sends one link in WhatsApp, IG, Marketplace or TikTok Shop chat; the QR is generated in the browser once funds are locked</small></div>
        <div class="proto-box"><span class="mono">Proof of funds + seller record</span><small>seller sees real get_invoice = Received; buyer sees the seller’s settled-sales record and bond before paying</small></div>
        <div class="proto-box"><span class="mono">ECDSA shipment proof</span><small>shipped sales publish a signed courier + tracking + note statement</small></div>
        <div class="proto-box"><span class="mono">Bond at stake</span><small>10% (min $5) testnet reserve, slashed by real keysend on ghost delivery</small></div>
        <div class="proto-box"><span class="mono">Dispute evidence + seller refund</span><small>buyer opens a dispute with note + photos; seller can respond/refund; buyer can still confirm</small></div>
      </div>
    </div>

    <div class="section-head left">
      <h2>Lifecycle</h2>
    </div>
    <div class="table-wrap lifecycle-wrap">
      <table class="protocol-table lifecycle-table">
        <thead><tr><th>Stage</th><th>What is true on Fiber</th><th>Who can move it forward</th></tr></thead>
        <tbody>
          <tr>
            <td data-label="Stage"><span class="pill pill-muted">awaiting buyer</span></td>
            <td data-label="What is true on Fiber">Sale terms pinned. No invoice yet.</td>
            <td data-label="Who can move it forward">Seller shares the protected link. Buyer opens it.</td>
          </tr>
          <tr>
            <td data-label="Stage"><span class="pill pill-muted">awaiting payment</span></td>
            <td data-label="What is true on Fiber">Buyer’s browser generated <code>R</code>, sent <code>H</code>. Gateway issued a real SHA-256 hold invoice with <code>final_expiry_delta</code> = delivery window + 10 min. Invoice <code>Open</code>.</td>
            <td data-label="Who can move it forward">Buyer pays the hold invoice (demo wallet or their own Fiber wallet).</td>
          </tr>
          <tr>
            <td data-label="Stage"><span class="pill pill-warn">funds locked</span></td>
            <td data-label="What is true on Fiber"><code>get_invoice(H) = Received</code>. TLC held in the paying channel; seller’s spendable balance unchanged. Delivery deadline runs on the wall clock; the protocol TLC outlives it by at least 10 min.</td>
            <td data-label="Who can move it forward"><b>Meetup:</b> seller shows handover QR, buyer inspects and confirms. <b>Shipped:</b> seller ships and signs a shipment proof.</td>
          </tr>
          <tr>
            <td data-label="Stage"><span class="pill pill-info">shipped</span></td>
            <td data-label="What is true on Fiber">Still <code>Received</code>. Gateway published an ECDSA P-256 shipment proof bound to sale, courier, tracking, note and time.</td>
            <td data-label="Who can move it forward">Buyer confirms when the item arrives → reveals <code>R</code>.</td>
          </tr>
          <tr>
            <td data-label="Stage"><span class="pill pill-good">paid · completed</span></td>
            <td data-label="What is true on Fiber"><code>settle_invoice(H, R) → Paid</code>; payment <code>Success</code> with preimage. Funds move to the seller instantly.</td>
            <td data-label="Who can move it forward">Receipt stored; preimage and R published as public proof. Final status verification runs in the background.</td>
          </tr>
          <tr>
            <td data-label="Stage"><span class="pill pill-slash">refunded · bond paid</span></td>
            <td data-label="What is true on Fiber">Deadline passed with no handover or shipment → <code>cancel_invoice(H)</code> at Received. Invoice <code>Cancelled</code>, payment <code>Failed / InvoiceCancelled</code>, no reverse payment. Bond keysend paid to the demo payer node. The hold’s <code>final_expiry_delta</code> is pinned past the deadline; if the service is offline past it, FNN TLC expiry returns the funds and on restart the gateway detects it from the payer payment status and still slashes the bond.</td>
            <td data-label="Who can move it forward">Automatic on the gateway scheduler. Buyer may open a dispute before the deadline to pause auto-refund for review.</td>
          </tr>
          <tr>
            <td data-label="Stage"><span class="pill pill-muted">cancelled</span></td>
            <td data-label="What is true on Fiber">Buyer cancels before shipment, or the seller refunds while funds are held or shipped → <code>cancel_invoice</code>, invoice cancelled, funds returned, no bond slash.</td>
            <td data-label="Who can move it forward">Buyer while funds are locked or unpaid; seller while awaiting payment, locked or shipped (including to resolve a dispute by refund).</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="faq-grid">
      <article class="faq-card">
        <h3>Why is the money safe for the buyer?</h3>
        <p>At <code>Received</code> the TLC is encumbered in the paying channel — the payer cannot spend that capacity elsewhere, and the seller cannot take it without <code>settle_invoice(H, R)</code>. Only the buyer’s browser holds <code>R</code>. If nothing is delivered by the deadline, the hold is cancelled at <code>Received</code> and the capacity is free again with no reverse payment. The seller bond is keysent to the operator-funded demo payer node used for demo payments; if you pay the raw invoice from an external wallet, only your TLC capacity returns — the bond does not follow that wallet.</p>
      </article>
      <article class="faq-card">
        <h3>Why is it safe for the seller?</h3>
        <p>Before meeting or shipping, the seller sees a real Fiber node state — <code>get_invoice = Received</code> — not a screenshot or a promise. Once funds are locked the buyer cannot walk away with the capacity: cancelling before shipment is possible, but after the seller ships, the buyer can only confirm or dispute. A seller can also refund while funds are held or shipped, and the buyer’s page shows the seller’s completed-sales record and bond before paying.</p>
      </article>
      <article class="faq-card">
        <h3>What happens in a dispute?</h3>
        <p>The buyer can open a dispute with a note and up to two photos while funds are locked or shipped. That pauses the deadline so the money stays locked. The seller can respond with a note and photo, and either side can finish the sale the normal way: the buyer confirms to release payment, or the seller refunds the buyer with <code>cancel_invoice</code> (no bond slash). There is no automated third-party arbiter yet — a dispute that neither side resolves leaves funds paused until one side acts.</p>
      </article>
      <article class="faq-card">
        <h3>Why not PayPal Goods &amp; Services or a bank transfer?</h3>
        <p>PayPal G&amp;S is reversible after delivery, holds payouts for weeks and still relies on a platform deciding a claim. A bank transfer is final in seconds, which is why social-marketplace scammers ask for it. Vouch gives the buyer a cryptographic hold only they can release, and gives the seller instant, final settlement on confirmation.</p>
      </article>
      <article class="faq-card">
        <h3>Is Vouch a marketplace?</h3>
        <p>No. Vouch does not host listings, chats or a feed — your deal stays wherever it started (Instagram, TikTok, WhatsApp, Facebook Marketplace, OLX, Telegram or X). There is nothing to migrate and no platform cut: you send one protected link and the money is locked until the buyer confirms the item is in their hands.</p>
      </article>
      <article class="faq-card">
        <h3>What stops the gateway or seller settling early?</h3>
        <p>Neither has <code>R</code>. The invoice was created on <code>H = SHA-256(R)</code> with the explicit <code>sha256</code> hash algorithm. The seller node can only move funds with <code>settle_invoice(H, R)</code>, and the gateway rejects any confirm call whose <code>sha256(R)</code> does not equal <code>H</code> with a logged <code>hash_mismatch</code>.</p>
      </article>
      <article class="faq-card">
<h3>What happens if Vouch is offline when a deadline passes?</h3>
        <p>The hold invoice is created with <code>final_expiry_delta</code> = delivery window + 10 min (FNN bounds 160 min–14 days), so the TLC outlives the delivery deadline by at least ten minutes. The gateway scheduler normally cancels at the deadline within a second. If the service is offline past the final expiry, FNN protocol TLC expiry returns the funds to the payer automatically; when Vouch comes back it detects the failed payer payment and still keysends the bond to the demo payer node.</p>
      </article>
      <article class="faq-card">
        <h3>Does the handover QR work offline?</h3>
        <p>The QR is generated in the seller’s browser from the sale page and can be saved as a PNG. Once the app shell and sale page have been visited, a service worker and a local last-known cache keep the seller desk (and its QR) and the buyer page rendering through a signal drop at the meet, with a clear “offline — last known state” banner and all payment actions disabled. Releasing payment needs connectivity: funds are not queued or settled offline, and a first-time scan without any prior load needs a connection.</p>
      </article>
      <article class="faq-card">
        <h3>What are the testnet limitations?</h3>
        <p>Payments, holds, settles, cancels, keysends and signatures are real on CKB Pudge testnet in Fibt (no real-money value; demo rate 1 Fibt = $100). The “testnet demo wallet” is an operator-funded node so any visitor can try the flow; the raw hold invoice is also shown for payment from any wallet. Seller and buyer profiles are demo identities, role links have no production authentication, and the seller bond is an operator-backed testnet reserve paid by real keysend to the demo payer node — not yet a trustless CKB cell script. Mainnet needs stablecoin/fiat rails, KYC/AML and platform partnerships. See the <a href="#/proof">live proof page</a> for the full real / labelled-aid / not-yet-built list and measured timings.</p>
      </article>
    </div>

    <div class="cta-banner">
      <div>
        <div class="eyebrow">SEE IT LIVE</div>
        <h2>Hold invoices, handover QR, signed shipment proofs, real refunds and a real bond slash.</h2>
        <p>The proof console publishes every RPC call, channel balance snapshot, preimage, keysend payout and measured timing.</p>
      </div>
      <div class="cta-actions">
        <a class="btn btn-dark btn-lg" href="#/proof">Open live proof</a>
        <a class="btn btn-outline btn-lg" href="#/sell">Create a protected sale</a>
      </div>
    </div>
  </section>`;
}

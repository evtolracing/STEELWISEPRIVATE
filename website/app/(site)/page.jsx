import Link from 'next/link';
import Media, { MediaView as MediaInline } from '@/components/Media';
import Icon from '@/components/Icon';
import Cta from '@/components/Cta';
import { readManifest } from '@/lib/storage';
import { slotMedia } from '@/lib/media';
import { SITE, demoHref } from '@/lib/site';

export const revalidate = 3600;

/** The eight steps of an order, in the order they happen. */
const FLOW = [
  ['Quote', "Price the customer's request"],
  ['Order', 'From a quote, the web store or the counter'],
  ['Plan', "Job placed on the branch's machines"],
  ['Process', 'Operators cut and process the steel'],
  ['Inspect', 'Pass, rework or hold'],
  ['Pack', 'Packed, tagged and staged'],
  ['Ship', 'Dispatched and delivered'],
  ['Bill', 'Invoiced on dispatch, then paid'],
];

const compare = [
  ['Customer asks', 'Phone call written on a pad, retyped later', 'The request is logged and becomes a quote'],
  [
    'Price and credit',
    'Look up the price sheet, ask accounting about credit',
    "The customer's price rule and credit limit are checked on the order",
  ],
  ['Plan', 'Whiteboard and a stack of travelers', 'The job goes on a machine at that branch, with its steps'],
  ['Cut', 'Operator asks the office what is next', 'Each machine shows its own queue, in priority order'],
  ['Inspect', 'Paper check sheet, if there is one', 'Pass, rework or hold, recorded against the job'],
  ['Ship and bill', 'Packing list typed, invoice typed again', 'The invoice is raised for exactly what is on the truck'],
  ['Where is it?', 'Walk the floor and ask around', 'Look at the Order Board'],
];

const more = [
  {
    icon: 'trace',
    title: 'Heat traceability',
    text: 'Every piece keeps the mill heat number and certificate of the steel it was cut from, from receiving to the customer.',
  },
  {
    icon: 'stack',
    title: 'Inventory at real cost',
    text: 'Coils and bundles are received, weighed and costed. Stock is held by branch and location and never goes below zero.',
  },
  {
    icon: 'badge',
    title: 'Quality and SPC',
    text: 'Inspections, nonconformance reports, corrective actions, SPC charts, supplier scorecards, and customer claims and returns.',
  },
  {
    icon: 'store',
    title: 'Four ways to sell',
    text: 'Sales desk, walk-in counter, web store and mobile reps, all on the same price, credit and tax rules.',
  },
  {
    icon: 'branch',
    title: 'Many branches, one system',
    text: 'Each branch runs its own stock and machines. Staff see their own branches; head office sees all of them.',
  },
  {
    icon: 'users',
    title: 'Roles and permissions',
    text: 'Saw operator to CFO: each person sees only the screens, actions and branches their job needs.',
  },
  {
    icon: 'ledger',
    title: 'The books, built in',
    text: 'Every sale, shipment, payment and return writes a balanced entry. Posted entries are reversed, never edited.',
  },
  {
    icon: 'wrench',
    title: 'Plant and people',
    text: 'Equipment maintenance, safety incidents and inspections, training and certifications, and contractor check-in.',
  },
];

export default async function Home() {
  const m = await readManifest();
  const hero = slotMedia(m, 'hero');
  const demo = slotMedia(m, 'demo-video');

  return (
    <>
      <section className="hero">
        <div className="wrap hero-grid">
          <div>
            <div className="eyebrow">Steel service center software</div>
            <h1>
              Quote it. Cut it. Ship it. <span className="accent">Know where every order stands.</span>
            </h1>
            <p className="lead">{SITE.tagline}</p>
            <div className="btn-row">
              <a className="btn btn-primary" href={demoHref}>
                Book a demo
              </a>
              <Link className="btn btn-ghost" href="#flow">
                See how an order flows
              </Link>
            </div>
            <ul className="hero-points">
              <li>Typed once, quote to invoice</li>
              <li>Every piece traced to its heat</li>
              <li>AI that asks before it acts</li>
            </ul>
          </div>
          {hero ? <Media item={hero} ambient /> : <FlowPanel />}
        </div>
      </section>

      <section className="section" id="flow">
        <div className="wrap split">
          <div>
            <div className="eyebrow">Quote to cash</div>
            <h2>One order. One record. From the first call to the last payment.</h2>
            <p className="lead">
              Sales, the warehouse, the shop floor, shipping and accounting all work from the same records. A quote becomes an order, a job,
              a shipment and an invoice without anyone typing it again.
            </p>
            <ul className="checks">
              <li>
                <div>
                  <b>The same rules in every channel</b>One price rule per customer, credit limits checked, and sales tax saved on every
                  order, whether it came from the desk, the counter, the web store or a rep.
                </div>
              </li>
              <li>
                <div>
                  <b>Planned on your machines</b>A planner turns the order into a job, picks the processing steps and puts each one on a
                  work center at that branch.
                </div>
              </li>
              <li>
                <div>
                  <b>Nothing ships uninspected</b>Each job passes a quality gate: pass, rework, hold or fail, recorded against the person
                  who made the call.
                </div>
              </li>
              <li>
                <div>
                  <b>Billed for what is on the truck</b>The invoice is raised the moment a shipment is dispatched. Part of an order can ship
                  early; only that part is billed.
                </div>
              </li>
            </ul>
          </div>
          {slotMedia(m, 'order-board') ? <Media item={slotMedia(m, 'order-board')} /> : <StageBoard />}
        </div>
        <div className="wrap">
          <div className="promise">
            <div>
              <b>Typed once</b>One record from the quote to the payment.
            </div>
            <div>
              <b>Traced to the mill</b>Any shipped piece traces back to its heat and certificate.
            </div>
            <div>
              <b>Always in view</b>Every open order on the Order Board, by stage.
            </div>
          </div>
        </div>
      </section>

      <section className="section dark" id="ai">
        <div className="wrap">
          <div className="section-head center">
            <div className="eyebrow">An assistant that knows its place</div>
            <h2>Ask in plain English. It answers from your real records.</h2>
            <p className="lead">
              The SteelWise assistant reads the same records as the screens, with exactly the same permissions as the person asking. It can
              suggest a change, but nothing happens until you press Confirm.
            </p>
          </div>
          <div className="cards">
            <AiCard
              item={slotMedia(m, 'assistant')}
              icon="chat"
              tag="Ask anything"
              title="Which jobs are waiting for inspection?"
              text="Ask about orders, jobs, stock or shipments the way you would ask a colleague. The answer is read live from the records, with links to open each one."
            />
            <AiCard
              icon="shield"
              tag="Changes need your Confirm"
              title="It proposes. You decide."
              text="The assistant can propose a change, like moving a job to packaging. It shows you what it will do and waits for Confirm. Questions and confirmed changes go in the audit log."
            />
            <AiCard
              icon="search"
              tag="No made-up figures"
              title="If it cannot find it, it says so."
              text="Answers come from your records, not from a guess. The assistant sees only the branches and screens your role can see, so it never shows anyone more than they could open themselves."
            />
          </div>
        </div>
      </section>

      {m.slots['demo-video'] && demo ? (
        <section className="section soft">
          <div className="wrap">
            <div className="section-head center">
              <div className="eyebrow">See it work</div>
              <h2>{demo.caption || 'SteelWise in a few minutes'}</h2>
            </div>
            <div style={{ maxWidth: 960, margin: '0 auto' }}>
              <Media item={demo} showCaption={false} />
            </div>
          </div>
        </section>
      ) : null}

      <section className="section soft">
        <div className="wrap">
          <div className="section-head">
            <div className="eyebrow">Before and after</div>
            <h2>One order. Two ways.</h2>
            <p className="lead">The same order, plate cut to size for a repeat customer, followed from the phone call to the payment.</p>
          </div>
          <div className="table-scroll">
            <table className="compare">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>The usual way</th>
                  <th>With SteelWise</th>
                </tr>
              </thead>
              <tbody>
                {compare.map(([a, b, c]) => (
                  <tr key={a}>
                    <td>{a}</td>
                    <td>{b}</td>
                    <td>{c}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="section" id="shop-floor">
        <div className="wrap split flip">
          <div>
            <div className="eyebrow">Shop floor</div>
            <h2>Every machine knows what to run next.</h2>
            <p className="lead">
              Operators see the jobs queued at their own machine, start and finish each step, and their time is tracked. Hot jobs go to the
              front of the line.
            </p>
            <ul className="checks">
              <li>
                <div>
                  <b>A board for every job</b>Ordered, scheduled, in process, waiting QC, packaging, ready to ship: each move is recorded
                  against a person.
                </div>
              </li>
              <li>
                <div>
                  <b>Weight and cost carried through</b>Cutting a coil into pieces keeps the weight, cost per pound and heat number. Scrap
                  is recorded and costed.
                </div>
              </li>
              <li>
                <div>
                  <b>Hold and come back</b>Any job can go on hold and pick up where it left off, with the reason on record.
                </div>
              </li>
            </ul>
          </div>
          {slotMedia(m, 'shop-floor') ? (
            <Media item={slotMedia(m, 'shop-floor')} />
          ) : (
            <div className="card placeholder-card">
              <div className="icon" style={{ width: 64, height: 64 }}>
                <Icon name="saw" />
              </div>
              <h3>Shop floor</h3>
              <p style={{ color: 'var(--muted)' }}>Saw, shear, router, plasma and more: each work center has its own queue.</p>
            </div>
          )}
        </div>
      </section>

      <section className="section soft">
        <div className="wrap">
          <div className="section-head">
            <div className="eyebrow">Everything else a service center runs on</div>
            <h2>From the mill heat to the general ledger, in one system.</h2>
          </div>
          <div className="cards four">
            {more.map((f) => (
              <div className="card" key={f.title}>
                <div className="icon">
                  <Icon name={f.icon} />
                </div>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </div>
            ))}
          </div>
          <p style={{ marginTop: 32 }}>
            <Link className="btn btn-outline" href="/features">
              See all features
            </Link>
          </p>
        </div>
      </section>

      {m.gallery.length > 0 && (
        <section className="section" id="gallery">
          <div className="wrap">
            <div className="section-head">
              <div className="eyebrow">Gallery</div>
              <h2>See SteelWise in action.</h2>
            </div>
            <div className="gallery">
              {m.gallery.map((g) => (
                <Media key={g.id} item={g} chrome={false} />
              ))}
            </div>
          </div>
        </section>
      )}

      <Cta />
    </>
  );
}

/** The stages a job moves through, drawn as a panel. Shown until a picture of the Order Board is uploaded. */
function StageBoard() {
  const stages = ['Ordered', 'Scheduled', 'In process', 'Waiting QC', 'Packaging', 'Ready to ship', 'Shipped', 'Completed'];
  return (
    <div className="flow-panel light" aria-label="The stages a job moves through">
      <div className="flow-title">Every job, by stage</div>
      <div className="stage-grid">
        {stages.map((st, i) => (
          <div className="stage" key={st}>
            <span className="flow-n">{i + 1}</span>
            {st}
          </div>
        ))}
      </div>
      <div className="flow-foot">Side tracks: any job can go On hold and come back, or be Cancelled. Every move is recorded against a person.</div>
    </div>
  );
}

/** The eight order steps, drawn as a panel. Shown wherever no picture has been uploaded yet. */
function FlowPanel() {
  return (
    <div className="flow-panel" aria-label="The life of an order in SteelWise">
      <div className="flow-title">The life of an order</div>
      <ol>
        {FLOW.map(([step, text], i) => (
          <li key={step}>
            <span className="flow-n">{i + 1}</span>
            <span>
              <b>{step}</b>
              {text}
            </span>
          </li>
        ))}
      </ol>
      <div className="flow-foot">Stock, the books and the audit trail update at every step.</div>
    </div>
  );
}

function AiCard(props) {
  return (
    <div className="card">
      {props.item ? (
        <div className="card-media">
          <MediaInline item={props.item} />
        </div>
      ) : (
        <div className="icon">
          <Icon name={props.icon} />
        </div>
      )}
      <div className="tag">{props.tag}</div>
      <h3>{props.title}</h3>
      <p>{props.text}</p>
    </div>
  );
}

import Media from '@/components/Media';
import Icon from '@/components/Icon';
import Cta from '@/components/Cta';
import { readManifest } from '@/lib/storage';
import { slotMedia } from '@/lib/media';

export const revalidate = 3600;

export const metadata = {
  title: 'Features',
  description:
    'Quotes and orders, planning, the shop floor, inventory with heat traceability, quality and SPC, packing, shipping and billing, and an AI assistant, for steel service centers.',
};

const features = [
  {
    slot: 'order-board',
    icon: 'store',
    eyebrow: 'Selling and orders',
    title: 'However a customer buys, the same rules apply.',
    lead: 'Quotes, orders, the counter, the web store and mobile reps, all on one set of prices, credit limits and tax rules.',
    points: [
      ['Quotes to orders', 'Staff log requests, build quotes, and turn accepted quotes into orders without retyping.'],
      ['Counter sales', 'Walk-in sales of shelf goods, rung up at the counter.'],
      ['Web store', 'Customers order online and see only their own orders and account. Staff accept each web order into a sales order.'],
      ['Mobile reps', 'Reps check stock, promise dates and place orders from a phone.'],
      ['Credit holds', 'Orders over a customer’s credit limit go on hold for a credit manager to release.'],
      ['The Order Board', 'Every open order, by stage, on one screen.'],
    ],
  },
  {
    slot: 'planning',
    icon: 'calendar',
    eyebrow: 'Planning and scheduling',
    title: 'Every job placed on the right machine.',
    lead: 'A planner turns an order into a job, picks the processing steps and places each one on a work center at that branch.',
    points: [
      ['Processing recipes', 'Standard steps for each kind of work, so a repeat job is planned the same way every time.'],
      ['Run-time estimates', 'Each step gets an estimated run time, so the schedule starts from real numbers.'],
      ['Priority and expedite', 'Mark a job hot and it moves to the front of its machine’s queue.'],
      ['Promise dates', 'Ship dates are worked out on the server from the plan, not guessed on the phone.'],
    ],
  },
  {
    slot: 'shop-floor',
    icon: 'saw',
    eyebrow: 'Shop floor',
    title: 'Operators see what to run next.',
    lead: 'Each work center shows its own queue. Operators start and finish each step, and their time is tracked.',
    points: [
      ['A stage for every job', 'Ordered, scheduled, in process, waiting QC, packaging, ready to ship, shipped, completed.'],
      ['Work orders', 'Cutting a coil into pieces keeps the weight, cost per pound and heat number. Scrap is recorded and costed.'],
      ['Every move recorded', 'Who moved a job, when, and why, for every step.'],
      ['On hold and back', 'Any job can be put on hold and picked up again, or cancelled, with the reason kept.'],
    ],
  },
  {
    slot: 'inventory',
    icon: 'trace',
    eyebrow: 'Inventory and traceability',
    title: 'Know what you have, where it is and what it cost.',
    lead: 'Steel comes in at its actual cost and keeps its mill heat number, from the receiving dock to the customer.',
    points: [
      ['Purchasing and receiving', 'Buyers order from suppliers; each coil or bundle is received, weighed and costed.'],
      ['Heat traceability', 'Every piece keeps the heat number and mill certificate of the steel it came from.'],
      ['Branch transfers', 'Move stock between branches at the same cost.'],
      ['Stock never goes negative', 'The database itself refuses a change that would take stock below zero.'],
    ],
  },
  {
    slot: 'quality',
    icon: 'badge',
    eyebrow: 'Quality and SPC',
    title: 'Nothing ships until it passes.',
    lead: 'A quality gate on every job, and the tools a quality manager needs around it.',
    points: [
      [
        'The quality gate',
        'Pass moves on to packaging, rework goes back to the floor, hold waits for a decision, fail is stopped and recorded.',
      ],
      ['NCRs and corrective actions', 'Nonconformance reports and the corrective actions that close them.'],
      ['SPC charts', 'Control charts from inspection readings, with alerts when a process drifts.'],
      ['Suppliers and customers', 'Supplier inspections and scorecards, and customer claims and returns.'],
    ],
  },
  {
    slot: 'shipping',
    icon: 'truck',
    eyebrow: 'Packing, shipping and billing',
    title: 'Invoiced the moment it leaves.',
    lead: 'Finished work is packed, tagged, loaded and dispatched, and the invoice is raised for exactly what is on the truck.',
    points: [
      ['Packing and tags', 'A packaging queue, tags, and staging for each load.'],
      ['Ship what is ready', 'Part of an order can ship early. Only that part is billed; the rest stays reserved for the customer.'],
      ['Load planning', 'Plan loads, compare freight and work an exceptions inbox.'],
      ['The books', 'Invoices, shipments, payments and returns each write a balanced entry. Periods can be closed.'],
    ],
  },
  {
    slot: 'assistant',
    icon: 'chat',
    eyebrow: 'AI assistant',
    title: 'Ask in plain English. Confirm before anything changes.',
    lead: 'The assistant sits beside the system and reads the same records, with the same permissions as the person asking.',
    points: [
      ['Answers from real records', 'Orders, jobs, stock and shipments, read live, with links to open each one.'],
      ['Sees only what you can see', 'The same role and branch limits as the screens.'],
      ['Changes need your Confirm', 'It can propose a change, such as moving a job. Nothing happens until you press Confirm.'],
      ['Everything is logged', 'Questions and confirmed changes go in the audit log.'],
    ],
  },
];

const alsoIncluded = [
  { icon: 'users', title: 'Roles and permissions', text: 'Built-in roles from saw operator to CFO, and custom roles on top.' },
  { icon: 'branch', title: 'Multi-branch', text: 'Several branches on one system, with one set of books for the whole company.' },
  {
    icon: 'wrench',
    title: 'Maintenance',
    text: 'Equipment register, preventive maintenance schedules, spare parts and maintenance work orders.',
  },
  {
    icon: 'shield',
    title: 'Safety',
    text: 'Incidents, inspections, work permits, stop-work authority, observations and corrective actions.',
  },
  { icon: 'badge', title: 'Training', text: 'A course catalog, certifications and a competency matrix for every employee.' },
  { icon: 'margin', title: 'Executive view', text: 'A cockpit for leadership, forecasts, what-if simulation and a log of key decisions.' },
];

export default async function FeaturesPage() {
  const m = await readManifest();
  return (
    <>
      <section className="page-hero">
        <div className="wrap">
          <div className="eyebrow">Features</div>
          <h1>Everything a steel service center runs on.</h1>
          <p className="lead">
            Selling, planning, the shop floor, inventory, quality, shipping and the books, in one system built for metals.
          </p>
        </div>
      </section>
      <section className="section">
        {features.map((f, i) => {
          const item = slotMedia(m, f.slot);
          return (
            <div className={`wrap split${i % 2 ? ' flip' : ''}`} key={f.slot} id={f.slot}>
              <div>
                <div className="eyebrow">{f.eyebrow}</div>
                <h2>{f.title}</h2>
                <p className="lead">{f.lead}</p>
                <ul className="checks">
                  {f.points.map(([b, t]) => (
                    <li key={b}>
                      <div>
                        <b>{b}</b>
                        {t}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
              {item ? (
                <Media item={item} />
              ) : (
                <div className="card placeholder-card">
                  <div className="icon" style={{ width: 64, height: 64 }}>
                    <Icon name={f.icon} />
                  </div>
                  <h3>{f.eyebrow}</h3>
                  <p style={{ color: 'var(--muted)' }}>{f.lead}</p>
                </div>
              )}
            </div>
          );
        })}
      </section>
      <section className="section soft">
        <div className="wrap">
          <div className="section-head">
            <div className="eyebrow">Also included</div>
            <h2>The plant and the business around the orders.</h2>
          </div>
          <div className="cards">
            {alsoIncluded.map((f) => (
              <div className="card" key={f.title}>
                <div className="icon">
                  <Icon name={f.icon} />
                </div>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
      <Cta />
    </>
  );
}

/**
 * manualContent.js — Single source of truth for in-app help manual.
 *
 * Each module exports:
 *   moduleId, title, shortDescription, icon, roles, divisions, routes,
 *   audience ('customer' for chapters written for customer logins; staff
 *   chapters leave it out — see help/helpAccess.js getModulesForUser),
 *   sections: [{ id, title, blocks }]
 *   sample: true when every screen of the chapter is a design sample with example data;
 *   sampleRoutes: [...] when only some are. The manual page then says so above the chapter.
 *
 * Block types:
 *   { type: 'text', value: '...' }
 *   { type: 'heading', value: '...' }
 *   { type: 'steps', items: ['Step text', ...] }
 *   { type: 'bullets', items: ['Bullet', ...] }
 *   { type: 'tip', value: '...' }
 *   { type: 'warning', value: '...' }
 *   { type: 'table', headers: [...], rows: [[...], ...] }
 *   { type: 'do-dont', dos: [...], donts: [...] }
 *   { type: 'troubleshoot', items: [{ problem, solution }, ...] }
 *   { type: 'fields', items: [{ name, required, description }, ...] }
 */

import manualOperations from './manualOperations.js'

const manualModules = [
  // ─── 1. ORDER INTAKE / CSR ───────────────────────────────────────────
  {
    moduleId: 'order-intake',
    title: 'Order Intake / CSR',
    shortDescription: 'Take customer orders by phone or in person. Build quotes, apply pricing, and submit orders for processing.',
    icon: 'PhoneInTalk',
    roles: ['CSR', 'SALES_REP', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/orders/intake'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Order Intake is where you enter new customer orders into the system. You can take orders from phone calls, walk-in customers, or emails. The system calculates pricing, checks inventory, and routes the order to the shop floor for processing.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'CSR (Customer Service Representative) — primary user, takes orders by phone or email',
            'Sales Rep — enters orders for their accounts',
            'Branch Manager — reviews and approves special pricing or rush orders',
          ]},
        ],
      },
      {
        id: 'before-you-start',
        title: 'Before You Start',
        blocks: [
          { type: 'bullets', items: [
            'Make sure you are logged in and your location is set correctly (check top-right corner)',
            'Have the customer name, account number, or phone number ready',
            'Know what products the customer wants (grade, thickness, width, length, quantity)',
            'Know if the customer needs any processing (cutting, shearing, bending, etc.)',
            'Check if the customer has a purchase order (PO) number',
          ]},
        ],
      },
      {
        id: 'create-new-order',
        title: 'How to Create a New Order',
        blocks: [
          { type: 'steps', items: [
            'Click "CSR Intake" in the sidebar under Order Intake.',
            'The intake form opens. Start by searching for the customer in the Customer field. Type the customer name or account number.',
            'Select the customer from the dropdown. Their account details (pricing level, credit status, ship-to address) will auto-fill.',
            'If the customer is new, click "Add New Customer" and fill in their details.',
            'In the Items section, click "Add Item" to add the first product.',
            'Search for the product by name, SKU, or description (e.g., "A36 plate" or "304 SS bar").',
            'Select the product. Enter the quantity, dimensions (thickness × width × length), and unit of measure.',
            'If the customer needs processing (cutting, drilling, bending), click "Add Processing" on that line item and select the operations.',
            'Repeat steps 5–8 for each item the customer wants.',
            'Review the order summary at the bottom: subtotal, processing charges, estimated weight, and shipping.',
            'Enter the customer PO number if they have one.',
            'Select the requested delivery date.',
            'Click "Submit Order" to send it for processing.',
          ]},
          { type: 'tip', value: 'If the customer is just asking for a price and not ready to order, use "Save as Quote" instead of "Submit Order". You can convert the quote to an order later.' },
        ],
      },
      {
        id: 'add-processing',
        title: 'How to Add Processing to an Item',
        blocks: [
          { type: 'steps', items: [
            'On the line item row, click the "Add Processing" button (gear icon).',
            'A processing panel opens. Select the type of processing: Cut to Length, Shear, Saw, Drill, Bend, etc.',
            'Enter the specifications for each operation (e.g., cut length = 48", quantity of pieces = 10).',
            'The system calculates estimated processing time and cost automatically.',
            'Click "Apply" to add the processing to the line item.',
            'The line item price will update to include processing charges.',
          ]},
          { type: 'warning', value: 'Double-check dimensions before submitting. Wrong dimensions mean rework and waste. Always read back dimensions to the customer.' },
        ],
      },
      {
        id: 'apply-special-pricing',
        title: 'How to Apply Special Pricing',
        blocks: [
          { type: 'steps', items: [
            'If the customer has contract pricing, it applies automatically when you select their account.',
            'To apply a manual discount, click the price field on any line item.',
            'Enter the override price or discount percentage.',
            'If the discount exceeds your authority level, the system will flag it for manager approval.',
            'Add a reason for the override in the "Override Reason" field (required).',
            'The override is logged in the Audit Trail for accountability.',
          ]},
          { type: 'do-dont', dos: [
            'Always enter a reason for price overrides',
            'Check the customer\'s contract pricing before manually discounting',
            'Verify the price with a manager if unsure',
          ], donts: [
            'Never override pricing without a documented reason',
            'Don\'t guess at contract pricing — look it up',
            'Don\'t approve your own overrides above your threshold',
          ]},
        ],
      },
      {
        id: 'rush-orders',
        title: 'How to Mark an Order as Rush',
        blocks: [
          { type: 'steps', items: [
            'On the order form, find the "Priority" dropdown near the top.',
            'Change it from "Standard" to "Rush" or "Critical".',
            'The system will check if the rush can be accommodated based on shop floor capacity.',
            'If capacity allows, the order is flagged with a red priority badge.',
            'If capacity is tight, you\'ll see a warning. Contact the shop floor supervisor before promising rush delivery.',
            'Rush orders may have additional charges — the system will add them automatically based on your location\'s rush pricing rules.',
          ]},
        ],
      },
      {
        id: 'common-mistakes',
        title: 'Common Mistakes to Avoid',
        blocks: [
          { type: 'do-dont', dos: [
            'Always confirm the ship-to address with the customer',
            'Double-check dimensions: thickness × width × length',
            'Read the order back to the customer before submitting',
            'Save the order as a draft if you need to step away',
            'Note any special instructions in the Notes field',
          ], donts: [
            'Don\'t submit without verifying inventory availability',
            'Don\'t forget to add processing if the customer needs it',
            'Don\'t skip the PO number for account customers — billing needs it',
            'Don\'t promise a delivery date without checking the schedule',
            'Don\'t leave the customer on hold — use "Save Draft" and call back',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Customer not found in search', solution: 'Try searching by phone number or partial name. If truly new, click "Add New Customer" to create them.' },
            { problem: 'Product not showing in catalog', solution: 'Check if you\'re searching in the right division (Metals vs. Plastics). Try a broader search term. If the product isn\'t in the catalog, contact your manager.' },
            { problem: 'Price seems wrong', solution: 'Check if contract pricing is applied. Verify the customer\'s price level. Check if weight-based pricing is calculating correctly for the dimensions entered.' },
            { problem: 'Can\'t submit order — validation error', solution: 'Look for red-highlighted fields. Common issues: missing customer, missing quantity, invalid dimensions, or missing PO number for account customers.' },
            { problem: 'Rush order rejected by system', solution: 'The shop floor may be at capacity. Contact the shop supervisor directly. You may need to adjust the delivery date or split the order.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'You see a green confirmation message with the Order Number (e.g., ORD-2026-0123)',
            'The order appears in the Order Board with status "SUBMITTED"',
            'The customer receives an order confirmation (if email is configured)',
            'The order shows up in the shop floor queue for scheduling',
          ]},
        ],
      },
    ],
  },

  // ─── 2. POS / RETAIL COUNTER ────────────────────────────────────────
  {
    moduleId: 'pos-retail',
    title: 'POS / Retail Counter',
    shortDescription: 'Process walk-in counter sales, cash-and-carry, and retail purchases at the service counter.',
    icon: 'Storefront',
    roles: ['CSR', 'COUNTER_SALES', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/pos', '/pos/retail'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The POS (Point of Sale) is for walk-in customers at the counter. It works like a cash register — you add items, apply pricing, take payment, and print a receipt. It is designed for fast counter sales.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Counter Sales Staff — primary user',
            'CSR — backup counter coverage',
            'Branch Manager — price approvals and overrides',
          ]},
        ],
      },
      {
        id: 'before-you-start',
        title: 'Before You Start',
        blocks: [
          { type: 'bullets', items: [
            'Make sure your cash drawer is ready and reconciled from the last shift',
            'Verify your location is correct in the system',
            'Have product quick-reference sheets nearby for common items',
          ]},
        ],
      },
      {
        id: 'ring-up-sale',
        title: 'How to Ring Up a Counter Sale',
        blocks: [
          { type: 'steps', items: [
            'Click "Retail POS" in the sidebar under Order Intake.',
            'The POS screen opens with a product search bar at the top.',
            'Type the product name or SKU in the search bar (e.g., "flat bar" or "A36").',
            'Click on the product from the dropdown results. It gets added to the order on the right side.',
            'Adjust the quantity by clicking the +/- buttons or typing the number.',
            'If the customer needs a specific length or cut, click the item to expand dimensions and enter them.',
            'Repeat for each product the customer wants.',
            'Review the subtotal at the bottom of the order panel.',
            'If the customer has an account, click "Select Customer" and search for their name. Contract pricing will apply automatically.',
            'For walk-in cash customers, leave it as "Walk-In" — retail pricing applies.',
            'Click "Place Order" to finalize.',
            'Select payment method: Cash, Credit Card, Check, or Account.',
            'Complete the payment process.',
            'Print or email the receipt.',
          ]},
        ],
      },
      {
        id: 'apply-discount',
        title: 'How to Apply a Counter Discount',
        blocks: [
          { type: 'steps', items: [
            'Click on the line item you want to discount.',
            'Click the "Discount" button or edit the unit price directly.',
            'Enter the discount percentage or new price.',
            'If the discount exceeds your authority (usually 10%), the system requires manager approval.',
            'A manager can approve by entering their PIN or scanning their badge.',
            'The discount is logged with your name and the manager who approved it.',
          ]},
          { type: 'tip', value: 'Remnant and drop items have pre-set discounts. Check the Steel Outlet section for clearance pricing before manually discounting.' },
        ],
      },
      {
        id: 'process-return',
        title: 'How to Process a Return',
        blocks: [
          { type: 'steps', items: [
            'Click "Returns" or the return icon in the POS header.',
            'Search for the original order by order number or customer name.',
            'Select the items being returned.',
            'Enter the return reason (defective, wrong item, customer changed mind, etc.).',
            'Verify the physical condition of the item.',
            'Click "Process Return" — the system creates a credit.',
            'Refund to original payment method or issue store credit.',
            'Print the return receipt for the customer to sign.',
          ]},
          { type: 'warning', value: 'All returns require manager approval. The manager must verify the item condition before processing.' },
        ],
      },
      {
        id: 'common-mistakes',
        title: 'Common Mistakes to Avoid',
        blocks: [
          { type: 'do-dont', dos: [
            'Always verify the item before the customer leaves the counter',
            'Count the items in the customer\'s order and match to the receipt',
            'Ask if the customer has an account — they may get better pricing',
            'Process payment before releasing the material',
          ], donts: [
            'Don\'t let customers leave without a receipt',
            'Don\'t process discounts above your authority without manager approval',
            'Don\'t skip weighing items that are priced by weight',
            'Don\'t forget to ask about processing needs (cuts, holes, bends)',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Product search returns no results', solution: 'Try a different search term. Check if you\'re in the right division. Some specialty items may be under a different name.' },
            { problem: 'Payment won\'t process', solution: 'For credit cards: check the card reader connection. Try a different card. For account billing: verify the customer\'s credit status is active.' },
            { problem: 'Price doesn\'t look right', solution: 'Check if the right customer is selected. Walk-in gets retail pricing; account customers get contract pricing. Verify dimensions are correct.' },
            { problem: 'Can\'t find the original order for a return', solution: 'Ask the customer for their receipt or order number. Search by date range if needed. Contact a manager if the order is older than 30 days.' },
            { problem: 'Drawer won\'t open', solution: 'Check the USB connection to the cash drawer. Try the manual release under the drawer. Contact IT if it persists.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'The order shows a green "Completed" status',
            'The receipt prints or emails successfully',
            'The payment amount matches the order total',
            'Inventory is automatically deducted for the sold items',
          ]},
        ],
      },
    ],
  },

  // ─── 3. E-COMMERCE SHOP ─────────────────────────────────────────────
  {
    moduleId: 'ecommerce-shop',
    title: 'E-Commerce Shop (Customer Portal)',
    shortDescription: 'Online storefront where customers browse products, configure orders, and submit purchases 24/7.',
    icon: 'Storefront',
    roles: ['ADMIN', 'BRANCH_MANAGER', 'ECOMMERCE_ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/shop', '/shop/search', '/shop/cart', '/shop/checkout', '/shop/orders'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The E-Commerce Shop is your online storefront. Customers can browse your product catalog, see real-time pricing and availability, configure cut-to-size orders, add processing, and submit orders online — 24 hours a day, 7 days a week. It handles both retail and account customers.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Customers — browse, shop, and place orders online',
            'E-Commerce Admin — manages catalog visibility, featured products, and online settings',
            'Branch Manager — reviews online orders and approves special requests',
            'CSR — assists customers with online orders via phone support',
          ]},
        ],
      },
      {
        id: 'manage-catalog',
        title: 'How to Manage the Online Catalog',
        blocks: [
          { type: 'steps', items: [
            'Navigate to "Catalog Admin" in the E-Commerce sidebar section.',
            'You will see a list of all products with their online visibility status.',
            'To show/hide a product online, toggle the "Visible" switch on its row.',
            'To feature a product on the homepage, check the "Featured" box.',
            'To change the sort order, drag products up or down in the list.',
            'Click "Save Changes" when done.',
          ]},
          { type: 'tip', value: 'Products with zero inventory still show online but display "Out of Stock". To completely hide them, turn off visibility.' },
        ],
      },
      {
        id: 'review-online-orders',
        title: 'How to Review Online Orders',
        blocks: [
          { type: 'steps', items: [
            'Online orders appear in the "Online Inbox" under Order Intake.',
            'New orders have a blue "NEW" badge.',
            'Click on an order to review the details.',
            'Verify the customer information, items, pricing, and delivery date.',
            'If everything looks good, click "Confirm Order" to move it to production.',
            'If something needs attention (pricing review, availability issue), click "Flag for Review" and add a note.',
            'If the order was a quote request, prepare the quote and send it back to the customer.',
          ]},
        ],
      },
      {
        id: 'online-settings',
        title: 'How to Configure Online Settings',
        blocks: [
          { type: 'text', value: 'Online Settings holds two things: the checkout rules for the web store, and the order cut-off times of each branch the store sells from. Saving needs the web shop administration right.' },
          { type: 'steps', items: [
            'Open "Online Settings" in the E-Commerce section of the sidebar.',
            'Checkout rules: set the auto-approve threshold, the amount above which a quote is required, the largest number of lines and quantity per line, guest checkout and whether account customers must give a PO number. Click the save button for the rules.',
            'Cut-off times: pick a branch in "Select Location". The list holds the real branches marked "sells from" under Administration, Locations. A branch whose times have never been saved says "not set yet".',
            'For each division, set the cut-off time in the branch\'s own time zone, whether next-day shipping is offered, the days it ships, and whether same-day pickup is offered.',
            'Add a blackout window (start, end and reason) for days the branch does not ship, such as a holiday or stock count.',
            'Save the branch. The change is recorded in the audit log with your name.',
          ]},
          { type: 'warning', value: 'A branch with no cut-off times saved promises nothing: the store, the cut-off clock and the promise check say the times are not set, and no next-day date is offered. The system never fills in a time by itself.' },
          { type: 'tip', value: 'If the page says the settings could not be loaded, nothing shown below that message is from the server. Use "Try again" before changing anything.' },
        ],
      },
      {
        id: 'common-mistakes',
        title: 'Common Mistakes to Avoid',
        blocks: [
          { type: 'do-dont', dos: [
            'Review online orders promptly — customers expect fast confirmation',
            'Keep the catalog up to date with correct pricing',
            'Respond to quote requests within 2 hours during business hours',
            'Monitor the Online Inbox for new orders throughout the day',
          ], donts: [
            'Don\'t leave online orders unconfirmed for more than 4 hours',
            'Don\'t forget to update product availability when stock runs out',
            'Don\'t ignore quote requests — they are potential sales',
            'Don\'t change online pricing without coordinating with the sales team',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Customer says they can\'t see a product online', solution: 'Check if the product\'s "Visible" toggle is on in Catalog Admin. Check if it\'s assigned to the right division.' },
            { problem: 'Online pricing doesn\'t match phone pricing', solution: 'Online shows retail pricing by default. Account customers see their contract pricing after logging in. Verify the customer\'s price level is set correctly.' },
            { problem: 'Customer can\'t complete checkout', solution: 'Check if the order meets the minimum amount. Verify their shipping address is valid. Check if their payment method is enabled in settings.' },
            { problem: 'Order shows up in the wrong location', solution: 'Check the customer\'s default location setting. The order routes to the location assigned to the customer\'s account.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'The customer receives an order confirmation email',
            'The order appears in the Online Inbox with status "NEW"',
            'After confirmation, the order moves to the Order Board for scheduling',
            'The customer can track their order status in "My Orders"',
          ]},
        ],
      },
    ],
  },

  // ─── 4. ONLINE ORDER INBOX / TRIAGE ────────────────────────────────
  {
    moduleId: 'online-inbox',
    title: 'Online Order Inbox / Triage',
    shortDescription: 'Review, confirm, or flag incoming online orders before they hit the shop floor.',
    icon: 'Inbox',
    roles: ['CSR', 'SALES_REP', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/orders/online-inbox'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Online Inbox shows all orders that came in through the website, email, or customer portal. You review each order, verify the details, and either confirm it (send to production) or flag it for attention. Think of it as a quality check before orders hit the shop floor.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'CSR — primary reviewer, handles most online order triage',
            'Sales Rep — reviews orders from their assigned accounts',
            'Branch Manager — handles flagged orders and escalations',
          ]},
        ],
      },
      {
        id: 'triage-an-order',
        title: 'How to Triage an Incoming Order',
        blocks: [
          { type: 'steps', items: [
            'Open the "Online Inbox" from the Order Intake sidebar section.',
            'You will see a list of orders sorted by newest first. New orders have a blue badge.',
            'Click on an order to open its detail panel.',
            'Review these items carefully:',
            '  → Customer name and account status (is their credit good?)',
            '  → Ship-to address (is it valid and complete?)',
            '  → Items and quantities (do they make sense for this customer?)',
            '  → Pricing (is the correct price level applied?)',
            '  → Delivery date (can we meet this date?)',
            '  → Special instructions (any unusual requests?)',
            'If everything checks out, click "Confirm Order". The order moves to the Order Board.',
            'If something needs attention, click "Flag for Review" and select the reason.',
            'If the order is a duplicate or invalid, click "Reject" and enter a reason.',
          ]},
        ],
      },
      {
        id: 'flag-reasons',
        title: 'When to Flag an Order',
        blocks: [
          { type: 'bullets', items: [
            'Pricing needs review — unusual discount or price override request',
            'Credit hold — customer account has a credit issue',
            'Availability concern — requested item may be out of stock',
            'Rush request — customer wants delivery faster than standard lead time',
            'Unusual quantity — order is much larger or smaller than typical',
            'Special processing — customer requests processing we may not offer',
            'Incomplete information — missing PO number, ship-to address, or contact',
          ]},
          { type: 'tip', value: 'When in doubt, flag the order. It\'s better to take an extra minute to verify than to send a wrong order to the floor.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Inbox is empty but customers say they placed orders', solution: 'Check the "All" tab instead of "New" — the order may have already been triaged. Check the spam/email filters if orders come via email integration.' },
            { problem: 'Can\'t confirm an order — button is grayed out', solution: 'The order may require manager approval first (e.g., credit hold, large discount). Check the flags and resolve them before confirming.' },
            { problem: 'Order shows wrong pricing', solution: 'Verify the customer\'s account has the correct price level. If needed, manually adjust the pricing before confirming.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'Confirmed orders disappear from the inbox and appear on the Order Board',
            'Flagged orders show an orange warning badge and stay in the inbox for review',
            'The customer receives a confirmation email when you confirm their order',
            'The inbox count badge decreases as you process orders',
          ]},
        ],
      },
    ],
  },

  // ─── 5. SCHEDULING & CAPACITY ──────────────────────────────────────
  {
    moduleId: 'scheduling-capacity',
    title: 'Scheduling & Capacity',
    shortDescription: 'Schedule jobs to work centers, manage daily capacity, and make next-day delivery promises.',
    icon: 'Schedule',
    roles: ['SCHEDULER', 'SHOP_SUPERVISOR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS'],
    routes: ['/schedule', '/planning'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Scheduling & Capacity lets you assign jobs to specific work centers (saws, brakes, lasers, etc.) on specific dates. It shows you how much capacity each work center has and warns you when you\'re overloading. It also powers the "next-day delivery promise" — the system can tell customers whether their order can ship tomorrow based on current shop floor load.' },
        ],
      },
      {
        id: 'schedule-screen',
        title: 'The Schedule Screen',
        blocks: [
          { type: 'text', value: 'The Schedule screen shows one day. Each row is a work center and each block is a job scheduled to start that day, placed at its scheduled hours. The work centers and jobs are your real ones.' },
          { type: 'bullets', items: [
            'Use the arrows or Today to change the day',
            'Booked is the share of the day that has a job scheduled on that work center. It is not a measure of how the machine actually ran',
            'Click a job to open its own screen',
            'A job scheduled for the day with no work center is not on the grid. A notice at the top says how many there are. Plan them on the Order Board',
            'Queue View lists the same jobs under each work center',
          ]},
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Scheduler — primary user, plans the daily and weekly schedule',
            'Shop Supervisor — reviews the schedule, adjusts based on floor conditions',
            'Branch Manager — reviews capacity utilization and bottlenecks',
          ]},
        ],
      },
      {
        id: 'before-you-start',
        title: 'Before You Start',
        blocks: [
          { type: 'bullets', items: [
            'Check the Order Board for new unscheduled jobs',
            'Know which work centers are available today (check maintenance schedule)',
            'Know your operator availability (who is on shift)',
            'Review any rush orders that need priority scheduling',
          ]},
        ],
      },
      {
        id: 'schedule-a-job',
        title: 'How to Schedule a Job',
        blocks: [
          { type: 'steps', items: [
            'Go to "Schedule" in the sidebar under Service Center.',
            'You will see a timeline view with work centers on the left and time slots across the top.',
            'Unscheduled jobs appear in a panel on the right side.',
            'Find the job you want to schedule. You can search by job number or customer.',
            'Option A — Drag and drop: Drag the job card and drop it onto the timeline at the desired work center and time.',
            'Option B — Click to schedule: Click the job card, then click "Schedule". Select the work center, date, and time slot from the form.',
            'The system shows a capacity check: green = good, yellow = tight, red = overloaded.',
            'If capacity allows, click "Confirm" to lock in the schedule.',
            'If overloaded, the system suggests alternative dates or work centers.',
            'The job now appears on the timeline with a colored bar showing duration.',
          ]},
          { type: 'tip', value: 'Schedule rush orders first thing in the morning. Then fill remaining capacity with standard orders.' },
        ],
      },
      {
        id: 'check-capacity',
        title: 'How to Check Daily Capacity',
        blocks: [
          { type: 'steps', items: [
            'On the Schedule page, look at the capacity bars above each work center.',
            'Green = under 70% utilized (room for more jobs)',
            'Yellow = 70–90% utilized (getting full)',
            'Red = over 90% utilized (at or over capacity)',
            'Click on a work center name to see a detailed breakdown of scheduled jobs.',
            'To see the weekly view, click the "Week" tab at the top.',
            'To see just today, click "Today".',
          ]},
        ],
      },
      {
        id: 'reschedule-a-job',
        title: 'How to Reschedule or Move a Job',
        blocks: [
          { type: 'steps', items: [
            'Find the job on the timeline (search by job number if needed).',
            'Drag it to a new time slot or work center.',
            'Or click the job and select "Reschedule" from the menu.',
            'Choose the new date, time, and work center.',
            'Click "Confirm" to update the schedule.',
            'The shop floor display updates automatically.',
          ]},
          { type: 'warning', value: 'Rescheduling a job may affect other jobs that depend on it. Check for downstream impacts before moving.' },
        ],
      },
      {
        id: 'common-mistakes',
        title: 'Common Mistakes to Avoid',
        blocks: [
          { type: 'do-dont', dos: [
            'Schedule rush orders first, then fill with standard',
            'Leave 10–15% capacity buffer for emergencies and rework',
            'Check material availability before scheduling a job',
            'Review the schedule at the start and end of each day',
          ], donts: [
            'Don\'t overload a single work center — spread the load',
            'Don\'t schedule jobs without checking operator availability',
            'Don\'t ignore red capacity warnings — they cause delays',
            'Don\'t move rush orders to make room for standard orders',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Job doesn\'t appear in the unscheduled list', solution: 'The job may already be scheduled. Check the timeline. Or the job hasn\'t been created yet — check the Order Board.' },
            { problem: 'Can\'t schedule to a specific work center', solution: 'The work center may be marked as "Down" for maintenance. Check the maintenance schedule. Or it may not support the required operation.' },
            { problem: 'Capacity shows red but schedule looks empty', solution: 'There may be maintenance windows blocked out. Or another scheduler may have just added jobs. Refresh the page to see the latest.' },
            { problem: 'Customer asking if we can deliver tomorrow', solution: 'Check the capacity for today and tomorrow. If there\'s room, you can promise next-day. If not, use the "Promise Check" feature to find the earliest available date.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'The job appears on the timeline at the scheduled date, time, and work center',
            'The job status changes from "PENDING" to "SCHEDULED"',
            'The capacity bar updates to reflect the new load',
            'The shop floor display shows the job in the operator\'s queue',
          ]},
        ],
      },
    ],
  },

  // ─── 6. SHOP FLOOR EXECUTION ───────────────────────────────────────
  {
    moduleId: 'shop-floor',
    title: 'Shop Floor Execution',
    shortDescription: 'Operators clock in to jobs, track time per operation, record materials used, and report completion.',
    icon: 'PrecisionManufacturing',
    roles: ['OPERATOR', 'SHOP_SUPERVISOR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS'],
    routes: ['/shopfloor', '/order-board'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Shop Floor Execution is the operator\'s screen. It shows all the jobs scheduled for their work center, lets them clock in and out of each job, record what they did, and flag any issues. It\'s designed to be simple enough to use with gloves on or on a shop floor touchscreen.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Operators — primary user, works on jobs and records progress',
            'Shop Supervisor — monitors progress, handles issues, reassigns work',
            'Branch Manager — reviews daily production output',
          ]},
        ],
      },
      {
        id: 'start-a-job',
        title: 'How to Start Working on a Job',
        blocks: [
          { type: 'steps', items: [
            'Go to "Shop Floor Queue" in the sidebar under Service Center.',
            'You will see a list of jobs assigned to your work center, sorted by priority.',
            'Find the next job to work on (highest priority or earliest due date).',
            'Click on the job card to open it.',
            'Review the job details: what to make, dimensions, material, and special instructions.',
            'Verify the material is staged at your work center.',
            'Click "Start Work" or "Clock In" to begin. The timer starts automatically.',
            'The job status changes to "IN PROGRESS" and shows on the board with a green "active" indicator.',
          ]},
        ],
      },
      {
        id: 'complete-operations',
        title: 'How to Complete Operations on a Job',
        blocks: [
          { type: 'steps', items: [
            'Each job has one or more operations listed (e.g., Saw, Shear, Bend, Drill).',
            'Start with the first operation. Click "Start" next to it.',
            'Perform the work following the specifications shown.',
            'When the operation is done, click "Complete" on that operation.',
            'The system asks you to confirm: pieces completed, scrap count, any notes.',
            'Move to the next operation and repeat.',
            'After the last operation is complete, click "Complete Job".',
            'The timer stops. Total time is recorded automatically.',
          ]},
          { type: 'tip', value: 'If you need to pause (lunch break, material wait), click "Pause". This stops the timer without closing the job.' },
        ],
      },
      {
        id: 'report-issue',
        title: 'How to Report an Issue',
        blocks: [
          { type: 'steps', items: [
            'While working on a job, click the "Report Issue" button (warning triangle icon).',
            'Select the issue type: Material Defect, Equipment Problem, Wrong Specs, Safety Concern, or Other.',
            'Add a description of what happened.',
            'Take a photo if possible (click camera icon or attach from phone).',
            'Click "Submit Issue". Your supervisor is notified immediately.',
            'The job may be paused or flagged depending on the severity.',
            'Wait for supervisor guidance before continuing.',
          ]},
          { type: 'warning', value: 'For safety concerns, STOP WORK IMMEDIATELY. Use the Stop Work Authority button (red stop sign) if there is a safety risk.' },
        ],
      },
      {
        id: 'record-scrap',
        title: 'How to Record Scrap',
        blocks: [
          { type: 'steps', items: [
            'When completing an operation, the system asks for piece counts.',
            'Enter "Good Pieces" — the number that passed quality check.',
            'Enter "Scrap Pieces" — the number that did not pass.',
            'Select the scrap reason: Setup Waste, Material Defect, Operator Error, Equipment Malfunction.',
            'The scrap is automatically deducted from yield calculations.',
          ]},
        ],
      },
      {
        id: 'common-mistakes',
        title: 'Common Mistakes to Avoid',
        blocks: [
          { type: 'do-dont', dos: [
            'Always clock in before starting work — it tracks your time',
            'Read the full job spec before cutting any material',
            'Report issues immediately — don\'t try to fix bad material',
            'Take your time on the first piece and verify dimensions',
            'Clock out of one job before clocking into another',
          ], donts: [
            'Don\'t start cutting without verifying the material matches the job',
            'Don\'t forget to record scrap — it affects inventory accuracy',
            'Don\'t skip the "Complete" step — the next department needs to know you\'re done',
            'Don\'t work on two jobs simultaneously without clocking properly',
            'Don\'t ignore "Rush" priority flags — those have customer delivery promises',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Job doesn\'t appear on my screen', solution: 'Check with your supervisor. The job may be assigned to a different work center. Or it may not be scheduled yet.' },
            { problem: 'Timer won\'t start', solution: 'Make sure you\'re not already clocked into another job. You can only be active on one job at a time. Complete or pause the other job first.' },
            { problem: 'Wrong material staged for the job', solution: 'Do NOT use the wrong material. Report the issue. Tag the material with "Do Not Use" and notify the material handler.' },
            { problem: 'Touchscreen not responding', solution: 'Clean the screen with a dry cloth. Remove gloves for the touchscreen. If it\'s frozen, press and hold the power button for 5 seconds to restart.' },
            { problem: 'Forgot to clock in before starting work', solution: 'Clock in now. Then go to "Edit Time" and adjust the start time. Your supervisor may need to approve the time edit.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'The job status changes to "COMPLETED" on the board',
            'All operations show green checkmarks',
            'Time tracking shows the total hours logged',
            'The job moves to the QC queue (or packaging if QC is not required)',
            'Your daily output count increases on the dashboard',
          ]},
        ],
      },
    ],
  },

  // ─── 7. PACKAGING & DROP TAGS ──────────────────────────────────────
  {
    moduleId: 'packaging-drop-tags',
    title: 'Packaging & Drop Tags',
    shortDescription: 'Build packages, print labels and drop tags, weigh and seal, then stage for shipping.',
    icon: 'Inventory2',
    roles: ['PACKAGING', 'WAREHOUSE', 'SHOP_SUPERVISOR', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/packaging', '/packaging/queue', '/packaging/qc-release', '/packaging/labels', '/packaging/staging', '/drop-tags/queue', '/drop-tags/print-center'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Packaging takes completed jobs and prepares them for shipping. You build packages (pallets, bundles, crates), weigh them, attach labels and drop tags, run a final quality check, and stage the package at the dock for pickup. Drop tags are the identification labels attached to each piece or bundle so it can be traced from the shop floor to the customer.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Packaging Operator — builds and labels packages',
            'QC Release — final quality check before shipping',
            'Warehouse Staff — moves packages to staging area',
            'Shipping Coordinator — verifies staged packages match shipments',
          ]},
        ],
      },
      {
        id: 'build-a-package',
        title: 'How to Build a Package',
        blocks: [
          { type: 'steps', items: [
            'Go to "Packaging Queue" in the sidebar (under Packaging & Custody or Drop Tag Engine).',
            'You will see a list of completed jobs ready for packaging.',
            'Click on a job to start packaging.',
            'Select the package type: Pallet, Bundle, Box, or Crate.',
            'Scan or manually enter each item going into the package.',
            'The system checks that each item belongs to this job.',
            'Place the package on the scale. Enter the actual weight.',
            'The system compares actual weight to estimated weight and flags if off by more than 2%.',
            'Add protective materials as needed (corner guards, wrapping, etc.).',
            'Click "Complete Package". The package gets a unique Package ID.',
          ]},
        ],
      },
      {
        id: 'print-drop-tags',
        title: 'How to Print Drop Tags',
        blocks: [
          { type: 'steps', items: [
            'Go to "Print Center" under Drop Tag Engine (or "Label Management" under Packaging).',
            'Search for the job or package by number.',
            'Select the tag type: Item Tag, Bundle Tag, Package Tag, or Shipping Label.',
            'Review the tag preview — verify all information is correct.',
            'Select the printer and number of copies.',
            'Click "Print". Tags print on the label printer.',
            'Attach each tag to the corresponding item or package.',
            'Scan the tag barcode to confirm it\'s applied (system records the attachment).',
          ]},
          { type: 'tip', value: 'Print extra tags as spares. Tags can get damaged during handling. Keep spares in the job folder.' },
        ],
      },
      {
        id: 'qc-release',
        title: 'How to Do QC Release',
        blocks: [
          { type: 'steps', items: [
            'Go to "QC Release Station" in the sidebar.',
            'Select the package from the queue.',
            'Run through the checklist: weight check, label check, item count, visual inspection.',
            'Each checkpoint has a pass/fail toggle. Mark each one.',
            'If all checks pass, click "Release for Shipping".',
            'If any check fails, click "Reject" and enter the reason. The package goes back for correction.',
            'Released packages move to the Staging Board.',
          ]},
        ],
      },
      {
        id: 'stage-for-shipping',
        title: 'How to Stage a Package',
        blocks: [
          { type: 'steps', items: [
            'Go to "Staging & Docks" in the sidebar.',
            'You will see a board showing dock lanes and parking spots.',
            'Physically move the package to the designated dock area.',
            'In the system, scan the package barcode or select it from the list.',
            'Assign it to a dock lane or staging spot.',
            'The shipping team can now see it\'s ready for pickup.',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Package weight is way off from estimate', solution: 'Recount the pieces in the package. Make sure no extra items were added by mistake. Check if the estimated weight in the system matches the product specs.' },
            { problem: 'Label printer not printing', solution: 'Check if the printer is powered on and connected. Verify label roll isn\'t empty. Try a test print from the printer menu. Restart the printer.' },
            { problem: 'Item scan doesn\'t match the job', solution: 'Verify you\'re packaging the correct job. The item may have been mixed up with another job. Set it aside and notify your supervisor.' },
            { problem: 'QC release rejected the package', solution: 'Read the rejection reason carefully. Fix the issue (recount items, replace damaged tag, re-weigh). Then re-submit for QC release.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'Package has a unique Package ID and barcode',
            'All items are scanned and linked to the package',
            'Weight is within tolerance',
            'All labels and drop tags are printed and attached',
            'QC Release shows green "PASSED"',
            'Package appears on the Staging Board at the assigned dock',
          ]},
        ],
      },
    ],
  },

  // ─── 8. SHIPPING / STAGING / DOCUMENTS ─────────────────────────────
  {
    moduleId: 'shipping',
    title: 'Shipping',
    shortDescription: 'Put order lines on a shipment, dispatch it, and record the delivery. Dispatch raises the invoice.',
    icon: 'LocalShipping',
    roles: ['SHIPPING', 'WAREHOUSE', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/shipping'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'A shipment is one truckload for one order: which lines, how much of each, from which branch, and on which carrier. Dispatching it takes the reserved stock out of inventory, updates the order, marks its jobs shipped and raises the invoice. Marking it delivered records who signed for it. Every step is recorded with the name of the person who did it.' },
          { type: 'text', value: 'The Freight screens (planner, comparison, tracking, exceptions, route optimization, dispatch planning) show example figures only and say so at the top. They are not connected to real shipments.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Shipping and warehouse staff: create, dispatch and deliver shipments',
            'Sales and customer service: create shipments and look up where an order is',
            'Everyone else on staff can view shipments but not change them',
          ]},
        ],
      },
      {
        id: 'find-shipment',
        title: 'How to Find a Shipment',
        blocks: [
          { type: 'steps', items: [
            'Go to "Shipping" in the sidebar.',
            'Type part of the shipment number, order number, customer name, carrier or bill of lading number in "Search shipments".',
            'Or choose a status: Not yet loaded, Loading, On the road, Delivered, Problem, Cancelled.',
            'Click a row to open the shipment.',
          ]},
          { type: 'text', value: 'The list shows the newest shipments first. When there are more than fit, the line under the table says how many there are in total; search to narrow it.' },
        ],
      },
      {
        id: 'create-shipment',
        title: 'How to Create a Shipment',
        blocks: [
          { type: 'steps', items: [
            'On the Shipping screen click "New shipment".',
            'Type the order number and click "Find order". The order must be confirmed.',
            'Each line shows what was ordered, what has shipped and what is left. Type how much goes on this truck in "Ship now". Leave a line empty to keep it off this shipment.',
            'Choose the branch it ships from. Carrier and bill of lading number are optional and can be added later.',
            'Click "Create shipment". The shipment opens.',
          ]},
          { type: 'text', value: 'A line that is waiting on a job says which job. A quantity that is already on another shipment that has not left is not offered again.' },
        ],
      },
      {
        id: 'dispatch',
        title: 'How to Dispatch a Shipment',
        blocks: [
          { type: 'steps', items: [
            'Open the shipment.',
            'Click "Carrier and truck" to record the carrier, bill of lading number, truck number and driver.',
            'When the truck is loaded, click "Dispatch", read the message, and click "Dispatch now".',
            'The status becomes "On the road". The invoice number and total appear under Invoice.',
          ]},
          { type: 'text', value: 'Dispatch cannot be undone on this screen. It is refused, with the reason, when the stock for a line is on hold or when a job for the line is not finished. An order waiting on a credit hold is not confirmed, so it cannot be put on a shipment until a manager releases it.' },
        ],
      },
      {
        id: 'mark-delivered',
        title: 'How to Mark a Shipment Delivered',
        blocks: [
          { type: 'steps', items: [
            'Open the shipment that is on the road.',
            'Click "Mark delivered".',
            'Type the name of the person who signed for it, if there is a signed receipt.',
            'Click "Mark delivered". The history shows who recorded the delivery and who signed.',
          ]},
        ],
      },
      {
        id: 'cancel-shipment',
        title: 'How to Cancel a Shipment',
        blocks: [
          { type: 'text', value: 'A shipment that has not left can be cancelled with "Cancel shipment". Nothing has moved, so stock and the order are unchanged and the lines can go on another shipment. A shipment that has been dispatched cannot be cancelled: record a return on the Returns screen.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: '"Order ... is not on file"', solution: 'Check the order number. It must be typed in full, for example SO-000123.' },
            { problem: '"Only confirmed orders can be shipped"', solution: 'The order is still a draft, on hold, or already complete. Open the order to see its status.' },
            { problem: 'A line shows nothing left to ship', solution: 'It has shipped, or it is already on a shipment that has not left. Search Shipping for the order number to find that shipment.' },
            { problem: 'Dispatch is refused', solution: 'The message says why: stock on hold, or a job not finished. Fix that first, then dispatch again.' },
            { problem: 'History says "Not recorded"', solution: 'The shipment was moved before names were recorded. Newer shipments always show a name.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'The shipment shows "On the road" and then "Delivered"',
            'The History table lists each step with a name',
            'An invoice number appears on the shipment after dispatch',
            'The order shows the shipped quantity',
          ]},
        ],
      },
      {
        id: 'invoices-and-payments',
        title: 'Invoices, Payments and Credits',
        blocks: [
          { type: 'text', value: 'Invoices are under Orders, Invoices. An invoice is raised when a shipment is dispatched and carries its share of the order tax. Click an invoice to see its lines, payments and history. "Record payment" takes an amount, a method and a check or reference number. Credits, refunds and cancelling an invoice need a manager. The History list names who issued the invoice and who recorded each payment, credit, refund or cancellation.' },
        ],
      },
    ],
  },

  // ─── 9. INVENTORY & TRANSFERS ──────────────────────────────────────
  {
    moduleId: 'inventory',
    title: 'Inventory (Stock Items)',
    shortDescription: 'Every tracked stock item: where it is, what it is, and whether it can be sold.',
    icon: 'Inventory',
    roles: ['INVENTORY_MANAGER', 'BUYER', 'RECEIVING_CLERK', 'SHIPPING_COORDINATOR', 'CSR', 'SALES_REP', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/inventory', '/units', '/receiving'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Inventory lists every stock item the company holds: each coil, sheet, plate, bar or bundle with its own item number. It is the same stock that order entry reserves, shipping ships and invoices bill, so what you see here is what the rest of the system sees. There is one stock list.' },
          { type: 'bullets', items: [
            'Each item shows its heat, grade, size, weight, location and status',
            'On hand is always the total of available, reserved and on hold. The database refuses a balance that does not add up',
            'Search covers every item, not only the page on screen',
          ]},
        ],
      },
      {
        id: 'find-stock',
        title: 'Finding a Stock Item',
        blocks: [
          { type: 'steps', items: [
            'Open Inventory from the menu',
            'Type an item number, heat number or grade in the search box, or pick a status or grade',
            'Click a row to open the item',
          ]},
          { type: 'text', value: 'The item screen shows its details, how much is available, reserved and on hold, and its history: when it was received, reserved, held, released and shipped.' },
        ],
      },
      {
        id: 'cost',
        title: 'Who Sees Cost',
        blocks: [
          { type: 'text', value: 'What an item cost the company is shown only to managers, the inventory manager and buyers. Sales staff see the list price instead. When a rep picks stock for an order line, the line is priced at the list price, never at cost.' },
        ],
      },
      {
        id: 'holds',
        title: 'Putting an Item on Hold',
        blocks: [
          { type: 'steps', items: [
            'Open the item and click Put on hold',
            'Choose the kind of hold and type the reason',
            'The available quantity moves to on hold, so it cannot be reserved for an order',
            'To end the hold, click Release hold. The quantity becomes available again',
          ]},
          { type: 'text', value: 'An item on hold cannot be shipped, even if it was reserved before the hold was placed. The hold records who placed it and who released it.' },
        ],
      },
      {
        id: 'edit',
        title: 'Changing an Item',
        blocks: [
          { type: 'text', value: 'Edit changes the description of an item: its size, temper, finish, coating and bin. Status, quantity and location do not change by typing over them. They change by receiving, reserving, holding, transferring and shipping, so there is always a record of why.' },
        ],
      },
    ],
  },

  // ─── CREDIT HOLDS ─────────────────────────────────────────────────
  {
    moduleId: 'credit-holds',
    title: 'Credit Holds',
    shortDescription: 'Orders that would put a customer over their credit limit wait for a manager.',
    icon: 'AttachMoney',
    roles: ['CSR', 'SALES_REP', 'CREDIT_MANAGER', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/orders/credit-holds'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'When you submit or confirm an order, the system adds up what the customer already owes on invoices, their other orders that are not invoiced yet, and this order. If the total is more than the credit limit on the account, the order is saved on hold and you see a warning with the figures. Nothing is lost: the order waits until a manager releases it.' },
          { type: 'bullets', items: [
            'A customer with no credit limit is never held',
            'Divisions and branches of a customer share the limit of the main account',
            'A draft is never held. The check happens when the order is submitted or confirmed',
            'Work orders cannot be started while an order is on credit hold',
          ]},
        ],
      },
      {
        id: 'release',
        title: 'Releasing a Hold (Managers)',
        blocks: [
          { type: 'steps', items: [
            'Open Orders, then Credit Holds. The list shows each held order, the credit limit, where the account would stand, and how much it is over',
            'Click Release on the order, or open the order and click Release hold in the yellow bar',
            'Add a note if you want, for example who approved it, and click Release hold',
            'The order goes ahead as if it had never been held',
          ]},
          { type: 'text', value: 'Every release is recorded with your name, the time, the figures and your note. An order you have released is not held again. Raising the customer credit limit (Customers, then Preferences) lets new orders through but does not release orders already on hold.' },
        ],
      },
    ],
  },

  // ─── 10. PRICING ──────────────────────────────────────────────────
  {
    moduleId: 'pricing',
    title: 'Pricing (List Prices and Customer Tiers)',
    shortDescription: 'The price list, the price levels, and which customers have a pricing tier.',
    icon: 'AttachMoney',
    roles: ['PRICING_MANAGER', 'SALES_REP', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/pricing'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Pricing shows what every product sells for. Each product has one list price, and each customer account pays that list price times its price level. The Pricing screen shows the price levels, the accounts that have a pricing tier, and the price list with what every level pays. Managers can change a list price there.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Managers: change list prices, and set customer pricing tiers and credit limits',
            'Sales reps and CSRs: look up what a customer pays for a product',
          ]},
        ],
      },
      {
        id: 'understand-pricing',
        title: 'Understanding the Pricing Tiers',
        blocks: [
          { type: 'text', value: 'Every product has one list price. What a customer pays is that list price times the price level of their account. The same price is used on the order entry screen, quotes, the counter, Sales Rep Mobile and the online store.' },
          { type: 'table', headers: ['Pricing tier on the account', 'Price level used', 'Standard setting'], rows: [
            ['No tier, or walk-in', 'Retail', 'List price'],
            ['Tier A', 'Contract B', '15% under list'],
            ['Tier B', 'Contract A', '8% under list'],
            ['Tier C', 'Volume', '12% under list'],
            ['Tier D', 'Retail', 'List price'],
          ]},
          { type: 'text', value: 'A tier with a start or end date only counts between those dates. Outside them the customer pays list price. A division or branch of a customer uses the tier of its parent account.' },
          { type: 'tip', value: 'The percentages are the standard settings. If a price level has been changed for your company, the price on the screen is the one that applies.' },
        ],
      },
      {
        id: 'update-retail-pricing',
        title: 'How to Change a List Price',
        blocks: [
          { type: 'steps', items: [
            'Go to "Pricing" under Sales & Customers in the sidebar.',
            'The top of the screen shows the price levels and the accounts that have a pricing tier.',
            'In the Price list, search for the product by SKU or name. Each row shows what every price level pays.',
            'Click "Change" on the product row (managers only).',
            'Enter the new list price in the unit shown (per cwt, lb, each and so on) and click "Save".',
            'New order lines use the new price at once, for every customer. Orders already entered keep their prices.',
          ]},
          { type: 'warning', value: 'A list price moves what every customer pays for that product. Only a manager can change one, and every change is written to the audit log with the old price, the new price and who changed it.' },
        ],
      },
      {
        id: 'set-contract-pricing',
        title: 'How to Give a Customer a Pricing Tier',
        blocks: [
          { type: 'steps', items: [
            'Go to "Preferences" under Customers in the sidebar.',
            'Pick the customer from the list.',
            'In the Pricing section, choose the Pricing Tier (A, B, C or D), or "No tier (list price)".',
            'Enter the Credit Limit if it should change.',
            'Click "Save Preferences".',
            'The new price applies at once to new lines on every sales screen and in the online store. Orders already entered keep their prices.',
          ]},
          { type: 'warning', value: 'Only a manager can change a pricing tier or a credit limit. Anyone in sales can save the other preferences. Every change to a tier or a limit is written to the audit log with who made it.' },
          { type: 'tip', value: 'Set the tier on the main account. Its divisions and branches follow it automatically.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Customer says their price is wrong', solution: 'Open Customers > Preferences and check the Pricing Tier on their main account. If the tier has an end date that has passed, the customer is back on list price until a manager renews it.' },
            { problem: 'Retail price seems too high or too low', solution: 'Check the base cost and margin settings. Compare to market pricing. Verify the unit of measure is correct ($/lb vs $/ft vs $/ea).' },
            { problem: 'Tier pricing not applying on an order', solution: 'Make sure the customer is selected on the order (not "Walk-In"). Open Customers > Preferences and check the Pricing Tier on the main account. If the tier has dates, check today is inside them.' },
            { problem: 'Sales tax looks wrong on an order', solution: 'Tax is charged at the rate for the state of the branch that sells the order, wherever it ships. A tax-exempt customer pays none. If a state shows no tax, its rate has not been entered yet: an administrator adds it under Admin > Sales Tax Rates.' },
            { problem: 'Remnant pricing not applying', solution: 'The item must be tagged as "REMNANT" or "DROP" in inventory. Check the item\'s status. If it should be a remnant, update it in inventory first.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'A new list price shows at once on the Pricing screen and on new order lines',
            'The customer\'s tier price applies automatically when the customer is selected',
            'The same customer sees the same price on the order screen, at the counter and in the online store',
            'Remnant items show discounted prices in the online store and POS',
          ]},
        ],
      },
    ],
  },

  // ─── 11. OVERRIDES & ACCOUNTABILITY ───────────────────────────────
  {
    moduleId: 'overrides',
    title: 'Overrides & Accountability',
    shortDescription: 'Track and audit every pricing override, capacity exception, and cutoff bypass for accountability.',
    icon: 'Gavel',
    roles: ['CSR', 'SALES_REP', 'SHOP_SUPERVISOR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/admin/audit-log'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Every time someone overrides a price, extends a cutoff time, bypasses a capacity limit, or makes an exception to standard rules, the system records it. The Override Audit Log shows who did what, when, why, and whether it was approved. This creates accountability and helps managers spot patterns.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Branch Manager — reviews overrides daily, spots patterns, coaches staff',
            'Admin — configures override thresholds and approval rules',
            'CSR / Sales Rep — creates overrides (sees their own history)',
            'Compliance — audits overrides for policy adherence',
          ]},
        ],
      },
      {
        id: 'review-overrides',
        title: 'How to Review the Override Audit Log',
        blocks: [
          { type: 'steps', items: [
            'Go to "Override Audit Log" in the sidebar under Administration.',
            'You will see a table of all overrides sorted by most recent.',
            'Each row shows: date, who made the override, type (pricing, cutoff, capacity), the original value, the override value, the reason given, and approval status.',
            'Use the filters at the top to narrow by: date range, override type, user, or approval status.',
            'Click on any row to see the full details including the order it was applied to.',
            'If an override looks suspicious, click "Flag for Review" to escalate.',
          ]},
        ],
      },
      {
        id: 'create-override',
        title: 'How Overrides Work (For CSRs)',
        blocks: [
          { type: 'text', value: 'You don\'t go to this page to create overrides. Overrides happen naturally when you change a price, extend a cutoff, or bypass a rule during order entry or scheduling. The system automatically logs it.' },
          { type: 'steps', items: [
            'When you change a price on an order that exceeds your threshold, a popup appears asking for the reason.',
            'Enter a clear, specific reason (e.g., "Customer matching competitor quote from X supplier").',
            'If the override is within your authority level, it\'s auto-approved.',
            'If it exceeds your authority, it routes to your manager for approval.',
            'You can see all your past overrides by filtering the audit log by your name.',
          ]},
          { type: 'do-dont', dos: [
            'Always enter a specific, honest reason for the override',
            'Reference competitor quotes or customer agreements when applicable',
            'Get approval before promising the override price to the customer',
          ], donts: [
            'Don\'t use vague reasons like "customer request" or "match price"',
            'Don\'t override pricing just to close a sale without proper justification',
            'Don\'t approve your own overrides — it requires a different person',
          ]},
        ],
      },
      {
        id: 'configure-thresholds',
        title: 'How to Configure Override Thresholds (Admin)',
        blocks: [
          { type: 'steps', items: [
            'Go to Administration → Settings.',
            'Click "Override Rules" or "Pricing Authorities".',
            'For each role (CSR, Sales Rep, Manager), set:',
            '  → Maximum discount percentage they can approve (e.g., CSR = 5%, Manager = 15%)',
            '  → Maximum dollar amount per override',
            '  → Whether they can override cutoff times',
            '  → Whether they can override capacity limits',
            'Click "Save". Changes take effect immediately.',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Override request pending for too long', solution: 'Check who the approver is and contact them directly. If the approver is unavailable, escalate to the next manager up.' },
            { problem: 'Override was rejected but customer expects the price', solution: 'Contact the customer and explain. Offer an alternative (different product, smaller discount, or escalate to branch manager).' },
            { problem: 'Can\'t see override history', solution: 'You can only see your own overrides unless you have Manager or Admin role. Ask your manager to pull the report.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'Every override appears in the audit log with a reason and approval status',
            'Pending overrides show a badge count in the manager\'s dashboard',
            'Approved overrides apply immediately to the order',
            'Rejected overrides revert the price to the standard amount',
          ]},
        ],
      },
    ],
  },

  // ─── 12. ADMIN SETTINGS ───────────────────────────────────────────
  {
    moduleId: 'admin-settings',
    title: 'Admin Settings',
    shortDescription: 'Configure locations, cutoff times, user roles, module access, and system-wide settings.',
    icon: 'Settings',
    roles: ['ADMIN', 'BRANCH_MANAGER'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/admin/users', '/admin/locations', '/admin/roles', '/admin/partners', '/admin/audit-log', '/admin/processing-recipes'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Admin Settings is where you configure the system itself. You manage user accounts and their roles, set up locations (branches/warehouses), configure cutoff times for next-day delivery, enable or disable modules per location, and set up integrations with external systems.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'System Admin — full access to all settings',
            'Branch Manager — manages users and settings for their location',
          ]},
        ],
      },
      {
        id: 'manage-users',
        title: 'How to Add or Edit a User',
        blocks: [
          { type: 'steps', items: [
            'Go to "User Management" under Administration in the sidebar.',
            'To add a new user, click "Add User".',
            'Fill in: name, email, phone, and temporary password.',
            'Assign a role: Operator, CSR, Sales Rep, Warehouse, Shipping, Supervisor, Manager, or Admin.',
            'Assign the user to one or more locations.',
            'Set module access — which modules this user can see and use.',
            'Click "Create User". They will receive a welcome email with login instructions.',
            'To edit an existing user, click their name in the user list. Make changes and click "Save".',
            'To deactivate a user (e.g., when they leave the company), toggle "Active" to off. Do not delete users — deactivate them to preserve audit history.',
          ]},
          { type: 'warning', value: 'Never share admin passwords. Each person should have their own account. This is critical for audit trails and accountability.' },
        ],
      },
      {
        id: 'staff-with-no-branch',
        title: 'Staff With No Branch',
        blocks: [
          { type: 'text', value: 'Most staff are held to their branches: they see the orders, stock, jobs and shipments of the branches on their login and nothing else. A staff login with no branch at all can sign in but sees none of those records, which looks to that person like an empty or broken system.' },
          { type: 'steps', items: [
            'Open "User Management". If any active staff login has no branch, a yellow notice at the top says how many.',
            'Click "Show them" to list only those logins. Each one is marked "No branch".',
            'Open the three-dot menu on a row, choose "Edit User", pick a home branch (and any other branches the person works at) and save.',
            'The login leaves the list and the count drops. When nobody is left, the notice says every active staff login has a branch.',
          ]},
          { type: 'tip', value: 'Customer and partner logins, and roles that see every branch (for example admin, executive and finance roles), are never counted: they do not need a branch. A branch manager does not see this notice, because people with no branch are outside every branch.' },
        ],
      },
      {
        id: 'roles-and-permissions',
        title: 'How to Change What a Role Can Do',
        blocks: [
          { type: 'steps', items: [
            'Go to "Roles & Permissions" under Administration in the sidebar. Only a super admin, tenant owner or admin can change roles.',
            'Click a role to open its grid. Each row is an area of the system; the boxes are View, Create, Edit and Delete. Other rights, such as issuing credits, are listed beside the row.',
            'Tick or clear boxes. The panel on the right previews the menu the role will see.',
            'Click "Save". A summary lists what is added and removed; confirm it.',
            'The change applies within a minute for everyone who holds the role. Their menu follows the next time they open or refresh the app.',
            'To undo your changes to a built-in role, open it and click "Reset to default".',
            'To make a new role, click "New role", name it, optionally start from an existing role, then choose its permissions.',
            'To stop a role you made from being given, open it and click "Switch off". Nothing is deleted, and "Switch on" brings it back. Move the people who hold it to another role first.',
            'To see the app as a role sees it, pick the role in "View as" in the top bar. Roles you made are listed under "Custom roles". The preview is view-only; click "End preview" to go back.',
          ]},
          { type: 'text', value: 'Rights that used to belong to managers by title are boxes under "Other rights": changing a list price, approving a discount, a customer\'s price tier and credit limit, releasing an order from credit hold, correcting a stock balance, releasing a quality hold, seeing what operators are paid, and printing a tag again past the limit. Each role starts with the ones it had before.' },
          { type: 'warning', value: 'The Super Admin and Tenant Owner roles always hold everything and cannot be changed. You can never tick a permission you do not hold yourself.' },
        ],
      },
      {
        id: 'roles-and-access-for-one-person',
        title: 'How to Give One Person Extra Roles or Exceptions',
        blocks: [
          { type: 'steps', items: [
            'Go to "User Management", open the three-dot menu on the person\'s row and choose "Roles & access".',
            'Roles tab: "Add a role" gives the person another role on top of their main role. Its permissions are added. Set "Until" to take it away by itself on a date.',
            'Roles tab: "Use a custom role as the main role" replaces the built-in role\'s permissions with a role you made. To go back, pick a built-in role in the Role box under "Edit User".',
            'Exceptions tab: give or take away a single permission for this one person. A reason is required. Taking away always wins over any role.',
            '"What they can do" shows the result. Hover a tick to see which role or exception it comes from.',
            'History shows who changed this person\'s access and what they gained or lost.',
            'Click "Save changes". It applies within a minute.',
          ]},
          { type: 'warning', value: 'You cannot change your own roles or exceptions, and you cannot give a role that holds more than you do.' },
        ],
      },
      {
        id: 'configure-locations',
        title: 'How to Add, Change or Switch Off a Location',
        blocks: [
          { type: 'text', value: 'A location is either a branch (a service center that sells, makes or ships) or a storage area inside a branch (a yard, floor area, rack or bin). Every branch list in the system, from the branch picker to the web store, is read from this screen. A super admin or the tenant owner can add, switch off and delete locations. An admin can change the details of an existing one.' },
          { type: 'steps', items: [
            'Open "Locations" under Administration.',
            'To add one, click "Add location". Give it a short code (for example CT) and a name, choose its type, and say whether it is a branch or a storage area inside another location.',
            'Fill in the address, phone, email, hours, time zone and manager. Tick the divisions it serves and the processes it can do.',
            'Tick "sells from" if orders can be sold at it, and "ships from" if shipments can leave from it. The web store and the cut-off settings list only branches that sell.',
            'Click save. The location appears in the branch lists straight away.',
            'To change one, click it in the list, edit the fields and save. A branch that is in use cannot be turned into a storage area.',
            'To stop using one, click "Switch off". The screen shows what is still attached to it. People assigned to it must be moved to another active branch, which the same box lets you choose.',
            '"Switch on" brings a switched-off location back.',
          ]},
          { type: 'warning', value: 'Switch off, do not delete. A location that has ever been used (orders, stock, jobs, shipments or people) cannot be deleted: switching it off removes it from every list and keeps its history. Delete is only for a location added by mistake that nothing has used.' },
        ],
      },
      {
        id: 'set-cutoff-times',
        title: 'How to Set Cutoff Times',
        blocks: [
          { type: 'text', value: 'A cutoff time is the deadline for an order to qualify for next-day shipping. If the cutoff is 2:00 PM, an order placed before 2:00 PM at that branch can ship the next shipping day; a later order ships the day after.' },
          { type: 'steps', items: [
            'Open "Online Settings" in the E-Commerce section of the sidebar and go to the cut-off times.',
            'Pick the branch in "Select Location".',
            'Set the cutoff time, next-day shipping, shipping days and same-day pickup for each division.',
            'Add blackout windows for days the branch does not ship.',
            'Save. The cutoff clock in the top bar and the promise check use the new times at once.',
          ]},
          { type: 'warning', value: 'Until a branch\'s times are saved, the clock and the promise check say they are not set and promise no date.' },
        ],
      },
      {
        id: 'manage-modules',
        title: 'How to Enable/Disable Modules',
        blocks: [
          { type: 'steps', items: [
            'Go to Administration → Module Settings (or Partner API → Module Config).',
            'You will see a list of all modules with toggle switches.',
            'Toggle a module on to make it visible to users with the appropriate role.',
            'Toggle a module off to hide it completely. Users will not see it in the sidebar.',
            'Module settings are per-location. Different locations can have different modules enabled.',
            'Click "Save" after making changes. Users may need to refresh their browser to see updates.',
          ]},
        ],
      },
      {
        id: 'processing-recipes',
        title: 'How to Manage Processing Recipes',
        blocks: [
          { type: 'steps', items: [
            'Go to "Processing Recipes" under Administration.',
            'Recipes define how long each processing operation takes, based on material type and thickness.',
            'To edit a recipe, click on the operation name (e.g., "Saw", "Shear", "Laser Cut").',
            'Adjust the time-per-unit for different thickness bands.',
            'Add setup time — the fixed time to prepare the equipment before processing.',
            'Click "Save". The new times will be used for scheduling and pricing estimates on future orders.',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'User can\'t log in', solution: 'Check if their account is active. Reset their password. Make sure their email is entered correctly. Check if they\'re using the right URL.' },
            { problem: 'User can\'t see a module', solution: 'Check two things: 1) Is the module enabled for this location? 2) Does the user\'s role have access to this module? Fix whichever is missing.' },
            { problem: 'Cutoff time seems wrong', solution: 'Check the time zone setting for the location. The cutoff is based on the location\'s time zone, not the user\'s browser time zone.' },
            { problem: 'Changes aren\'t showing up for users', solution: 'Ask users to refresh their browser (Ctrl+Shift+R). Some settings require a full page reload to take effect.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'New users can log in with their credentials',
            'Users see only the modules assigned to their role',
            'Location settings (cutoff times, divisions) are reflected in the app header',
            'Processing recipe changes show in scheduling time estimates',
            'The audit log captures who made configuration changes',
          ]},
        ],
      },
    ],
  },

  // ─── 13. COMMAND CENTER ──────────────────────────────────────────────
  {
    moduleId: 'command-center',
    title: 'Command Center',
    shortDescription: 'Your operational nerve center — real-time dashboards, KPIs, and the Ops Cockpit for monitoring the entire service center.',
    icon: 'Dashboard',
    roles: ['BRANCH_MANAGER', 'OPS_MANAGER', 'PLANT_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/ops-cockpit', '/role-dashboard'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Command Center is where managers and operators get a real-time view of everything happening across the service center. The Ops Cockpit shows live production status, order pipeline, shipment progress, and critical alerts in a single screen. My Dashboard gives each user a personalized view based on their role — CSRs see their open orders, shop supervisors see machine utilization, shipping staff see outbound loads.' },
        ],
      },
      {
        id: 'ops-cockpit',
        title: 'Ops Cockpit',
        blocks: [
          { type: 'text', value: 'The Ops Cockpit is the main operational overview. It displays live tiles for orders in progress, jobs on the shop floor, packages staged, shipments out for delivery, and any bottlenecks or alerts.' },
          { type: 'steps', items: [
            'Click "Ops Cockpit" in the sidebar under Command Center.',
            'The cockpit loads with real-time tiles. Each tile shows a count and status color (green = on track, yellow = warning, red = behind).',
            'Click any tile to drill down into the detail view (e.g., clicking "Jobs In Progress" opens the Shop Floor Queue filtered to active jobs).',
            'Use the time range selector at the top to switch between Today, This Week, or This Month.',
            'The alerts ribbon at the top shows critical items: overdue orders, stuck jobs, equipment alarms, or quality holds.',
            'Click an alert to jump directly to the affected item.',
          ]},
          { type: 'tip', value: 'The Ops Cockpit auto-refreshes every 30 seconds. You can also click the refresh icon in the top-right corner to force an immediate update.' },
        ],
      },
      {
        id: 'my-dashboard',
        title: 'My Dashboard',
        blocks: [
          { type: 'text', value: 'My Dashboard is personalized for each user based on their role. It shows the KPIs, tasks, and shortcuts most relevant to your daily work.' },
          { type: 'bullets', items: [
            'CSR Dashboard — open orders, pending quotes, recent customer activity, follow-up reminders',
            'Shop Supervisor Dashboard — machine utilization, job queue, operator attendance, quality alerts',
            'Shipping Dashboard — outbound loads, staged packages, carrier ETAs, delivery exceptions',
            'Manager Dashboard — revenue metrics, throughput, on-time delivery %, labor efficiency',
          ]},
          { type: 'steps', items: [
            'Click "My Dashboard" in the sidebar under Command Center.',
            'Your role-specific dashboard loads automatically.',
            'Use the widget gear icon to customize which tiles appear and their layout.',
            'Drag and drop tiles to rearrange them.',
            'Click "Add Widget" to include additional KPIs from the available library.',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Tiles show stale data', solution: 'Click the refresh icon. If still stale, check your internet connection. The cockpit requires a live connection to the server.' },
            { problem: 'Dashboard is blank or missing widgets', solution: 'Your role may not have a default dashboard configured. Ask an admin to assign dashboard widgets to your role under Admin > User Management.' },
            { problem: 'Alert count seems wrong', solution: 'Alerts are scoped to your assigned location. Make sure your location is set correctly in the top-right corner of the app.' },
          ]},
        ],
      },
    ],
  },

  // ─── 14. EXECUTIVE SUITE ─────────────────────────────────────────────
  {
    moduleId: 'executive',
    // These screens of the chapter are design samples with example data.
    sampleRoutes: ['/executive/simulation', '/executive/digital-twin'],
    title: 'Executive Suite',
    shortDescription: 'Strategic analytics for leadership — simulations, forecasts, decision logs, digital twin, and speed metrics.',
    icon: 'Insights',
    roles: ['EXECUTIVE', 'VP_OPS', 'PLANT_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/executive/cockpit', '/executive/simulation', '/executive/forecast', '/executive/decisions', '/executive/digital-twin', '/executive/compression-metrics'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Executive Suite is designed for leadership to make data-driven strategic decisions. It includes six sub-modules: an executive cockpit with high-level KPIs, a simulation workspace for what-if scenarios, a forecast explorer for demand and revenue projections, a decision log for tracking strategic choices, a digital twin for virtual plant modeling, and compression metrics for measuring operational speed.' },
        ],
      },
      {
        id: 'executive-cockpit',
        title: 'Executive Cockpit',
        blocks: [
          { type: 'text', value: 'Every figure on the cockpit is worked out from your records when the screen opens: orders booked and invoiced, gross margin, on-time delivery, the open backlog and work in progress, inventory value and turns, receivables aging, throughput by work center, and safety and quality holds. Each tile says what it counts and over which period.' },
          { type: 'steps', items: [
            'Click "Executive Cockpit" under the Executive section in the sidebar.',
            'The risk score at the top adds up the rules that fire (late orders, past-due receivables, slow-moving stock, stop-work orders, waiting approvals and others). The breakdown lists each one with its points.',
            'Suggested actions name what to do first. "Go to it" opens the screen where it is done; "Log decision" records what leadership decided in the Decision Log.',
            'The late orders table lists open orders past their promised date. Click a row to open the order.',
            'Click "Refresh" to work the figures out again.',
          ]},
          { type: 'tip', value: 'Gross margin is measured only on sales whose material cost is known, and the tile shows how much of the sales that covers. Inventory turns use the same costed sales of the last 90 days.' },
        ],
      },
      {
        id: 'simulation',
        title: 'Simulation Workspace',
        blocks: [
          { type: 'text', value: 'Run what-if scenarios to test the impact of pricing changes, capacity additions, or demand shifts before making real decisions.' },
          { type: 'steps', items: [
            'Click "Simulation" in the sidebar under Executive.',
            'Choose a scenario type: Pricing Change, Capacity Change, Demand Shift, or Custom.',
            'Set your variables (e.g., "Increase plate prices by 5%" or "Add one saw shift").',
            'Click "Run Simulation" — the system calculates projected revenue, margin, throughput, and delivery times.',
            'Review the results. Save the scenario for comparison or share it with other executives.',
            'Use "Compare Scenarios" to put two or more saved scenarios side by side.',
          ]},
          { type: 'tip', value: 'Simulations use the last 90 days of real data as their baseline. For more accurate results, make sure recent data (orders, production, costs) is up to date.' },
        ],
      },
      {
        id: 'forecast-explorer',
        title: 'Forecast Explorer',
        blocks: [
          { type: 'text', value: 'The forecast is a statistical forecast of weekly orders, made from your order history. The method depends on how much history a series has: a 4-week moving average for 6 to 15 weeks, Holt exponential smoothing with a damped trend for 16 to 103 weeks, and Holt-Winters with a 52-week season from 104 weeks. The screen shows the method, its settings and its accuracy on the last 4 weeks (WAPE: the misses as a share of what was ordered).' },
          { type: 'steps', items: [
            'Click "Forecasts" under Executive in the sidebar.',
            'Choose to forecast the total, by product category or by branch, in dollars or pounds, 4, 13 or 26 weeks ahead.',
            'Click a series in the table to see its history, the forecast and the P10 to P90 band (the range the orders should fall in 8 times out of 10).',
            'Click "Save forecast" to keep the forecast as it stands, with a note.',
            'Saved forecasts are listed below. Open one to compare what was forecast with what was then ordered, week by week.',
          ]},
        ],
      },
      {
        id: 'decision-log',
        title: 'Decision Log',
        blocks: [
          { type: 'text', value: 'A running record of strategic decisions made by leadership — pricing changes, investment approvals, policy updates — with context and outcomes tracked over time.' },
          { type: 'steps', items: [
            'Click "Decision Log" under Executive.',
            'The log shows the decisions with their number, date, type, who decided and status. Search and filter by type, status and date.',
            'Click "Log decision" to record one: title, type, description, the conditions it depends on (one per line) and the expected outcome (one "name: figure" per line).',
            'Click a decision to open it. A pending decision can be approved, rejected or cancelled; an approved one executed or cancelled. "Edit" changes a pending or approved decision.',
            'When the result is known, click "Record outcome" to enter the actual figures next to the expected ones.',
            '"Export CSV" downloads the log as filtered; "Board summary" gives a printable summary of the period.',
          ]},
        ],
      },
      {
        id: 'digital-twin',
        title: 'Digital Twin',
        blocks: [
          { type: 'text', value: 'A virtual model of your service center — equipment layout, material flow, and process relationships — used for planning, optimization, and bottleneck analysis.' },
          { type: 'steps', items: [
            'Click "Digital Twin" under Executive.',
            'The twin view renders a visual model of your plant floor with equipment nodes and material flow arrows.',
            'Color-coded nodes show real-time status: green (running), yellow (idle), red (down), blue (maintenance).',
            'Click any equipment node to see its current job, utilization rate, and upcoming schedule.',
            'Use "Highlight Bottleneck" to identify the constraint in your current workflow.',
            'Toggle "Heat Map" to overlay throughput density across the plant.',
          ]},
        ],
      },
      {
        id: 'speed-metrics',
        title: 'Speed / Compression Metrics',
        blocks: [
          { type: 'text', value: 'Measures how fast orders move through the system — from intake to shipment — and identifies where time is being lost.' },
          { type: 'steps', items: [
            'Click "Speed Metrics" under Executive.',
            'The dashboard shows average cycle times for each stage: Order Entry → Scheduling → Production → Packaging → Shipping.',
            'Compare current cycle times against targets (set in Admin > Settings).',
            'Click any stage to see a breakdown by product type, shift, and operator.',
            'Use the "Trend" view to see if cycle times are improving or degrading over time.',
            'The "Compression Score" is a single number (0-100) rating your overall speed. Higher is better.',
          ]},
          { type: 'tip', value: 'Focus improvement efforts on the stage with the longest average cycle time — that is your biggest opportunity for time compression.' },
        ],
      },
    ],
  },

  // ─── 15. ORDER BOARD ─────────────────────────────────────────────────
  {
    moduleId: 'order-board',
    title: 'Order Board (Service Center)',
    shortDescription: 'Kanban-style board showing all orders across their lifecycle stages — from intake through shipping.',
    icon: 'ViewKanban',
    roles: ['CSR', 'SHOP_SUPERVISOR', 'BRANCH_MANAGER', 'OPS_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/order-board'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Order Board is a visual Kanban view of every order in the service center. Orders are displayed as cards moving through columns that represent lifecycle stages: New, Scheduled, In Production, Packaging, Staged, Shipped, and Delivered. It gives everyone a quick snapshot of where every order stands.' },
        ],
      },
      {
        id: 'using-the-board',
        title: 'How to Use the Order Board',
        blocks: [
          { type: 'steps', items: [
            'Open Order Board from the menu',
            'Each card is one job. The columns are the stages a job moves through, from ordered to shipped',
            'Click a job that is still Ordered to plan it: choose its work center and dates',
            'Click any other job to open its own screen',
            'Drag a card to another column to move the job, if your role allows it. A move the rules do not allow is refused and the card goes back',
          ]},
          { type: 'tip', value: 'Most jobs move by themselves as work is done on the shop floor, inspected and shipped. Moving a card by hand is for exceptions.' },
        ],
      },
      {
        id: 'order-detail-panel',
        title: 'The Job Screen',
        blocks: [
          { type: 'text', value: 'The job screen shows one job as it really is. Where something has not been recorded, it says so.' },
          { type: 'bullets', items: [
            'Header: the job number, its status and priority, and the customer order it is for',
            'Work: the operation, work center, who it is assigned to, the instructions and the notes',
            'Dates: when it is scheduled, and when work really started, finished and shipped',
            'Weights and shipping: weight in, weight out, scrap, carrier and tracking number',
            'History: every change of status, with the time, who made it and the reason they gave',
          ]},
          { type: 'steps', items: [
            'To move the job, click Change status',
            'Choose the new status and type the reason',
            'Click Change status. The change is saved and added to the history with your name',
          ]},
          { type: 'text', value: 'Some moves are refused, with the reason shown: a job that has not started cannot be marked shipped or completed, a job that is ready to ship cannot go back to scheduled, and a completed or cancelled job cannot be changed. A job for a customer order is marked shipped by its shipment, not by hand. The reason you type goes into the history. It does not replace the notes on the job.' },
          { type: 'text', value: 'Steps that happened before status changes were recorded with a name show only their times.' },
          { type: 'text', value: 'Plan: the steps of the job in order, with the machine each one is on and whether it is finished, running or not started. A plan often has to change while the job is in production, for example when a machine goes down.' },
          { type: 'text', value: 'Planning a job: the Plan Job box fills in the material by itself. Thickness, width, length, grade and form come from the order line, or from the stock item a work order cuts, and the box says which. Change anything that is wrong. Each step then asks what the person at the machine needs: pieces, a cut length or width (a saw asks a cut length, a shear a length and width, a slitter a slit width and number of cuts), a tolerance, and instructions for the step. None of these is required, but a step with nothing said shows a warning on the Shop Floor.' },
          { type: 'text', value: 'What to do at a step shows wherever the job does: on the card on the Order Board and the Production Workflow board (the step the job is on now), on the job screen beside each step, on the order and the work order, in each machine\'s queue on the Shop Floor, and large at the top of the job an operator has selected.' },
          { type: 'text', value: 'Step lights: the job screen, the cards on the Order Board, the cards on the Production Workflow board, each machine\'s queue on the Shop Floor, the Queue View of the Schedule, the work orders on an order\'s page and a work order\'s page show one light for each step of the plan, in order, with the step\'s name written on it. Green with a tick is finished, the glowing blue light is the step running now, an orange outline is a step queued at its machine, and grey is not started. Nothing needs pointing at; pointing adds the machine. On the Shop Floor the light with the dark ring is the step for the machine you are looking at.' },
          { type: 'text', value: 'The Production Workflow board (Planning, Workflow Board) is worked with the mouse. Click a card to open the job: a job that is not planned opens the Plan Job box, any other opens a window with every step, what to do at it, and buttons for everything below. Drag a card up or down its column to put the jobs in the order you want; the order is kept for everyone, and jobs you have not placed follow the ones you have. Drag a card to another column to move the job: onto Queued to pick a machine for its next step, back to Waiting for a machine to take it off, onto Waiting QC, Packaging, Ready to ship or On hold to move it there, and from one of those back into production. The column says what a drop will do before you let go. A step is started and finished at its machine on the Shop Floor, where the operator, pieces and time are recorded, so a card cannot be dragged into Running or Steps done. Work center leads, production managers, schedulers, branch managers and administrators can arrange the board. The search box finds a job by its number, order, customer, step or machine; clear it to arrange. On the Planning page, each count opens the board at that column and each machine opens its queue.' },
          { type: 'text', value: 'Change plan is also on the boards: the fork button on a card on the Order Board and the Production Workflow board, a click on a job on the Schedule, and the Change plan button under a job on a machine\'s queue on the Shop Floor.' },
          { type: 'steps', items: [
            'To change the plan, click Change plan',
            'Pick another machine for a step, rename it, move it up or down, remove it, or click Add a step',
            'Type why the plan is changing and click Save the plan. The change is added to the history with your name',
          ]},
          { type: 'text', value: 'Finished steps are locked. A step that is running or has time recorded can move to another machine of the same kind: the time already recorded stays with the first machine and the clock carries on at the new one. Such a step cannot be removed or become another kind of work. A step put on a machine shows in that machine\'s queue straight away. Work center leads, schedulers, production managers, branch managers and administrators can change a plan; everyone else can view it.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Order card stuck in a column', solution: 'Check the underlying job status in Shop Floor Queue. If the job is done but the order card didn\'t move, there may be a pending QC hold or packaging step that needs to complete first.' },
            { problem: 'Can\'t find an order on the board', solution: 'Check the filters — you may have a filter active that hides it. Also check the "Completed" and "Cancelled" archive tabs at the bottom.' },
          ]},
        ],
      },
    ],
  },

  // ─── 16. RECEIVING ───────────────────────────────────────────────────
  {
    moduleId: 'receiving',
    title: 'Receiving',
    shortDescription: 'Bring stock into the building, one item at a time or from a file.',
    icon: 'MoveToInbox',
    roles: ['RECEIVING_CLERK', 'INVENTORY_MANAGER', 'BUYER', 'SHIPPING_COORDINATOR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/receiving'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Receiving turns a delivery into stock. Each receipt creates the stock item, its balance and a record of who received it, when and where, in one step. The item is on the Inventory list and can be reserved for orders straight away.' },
          { type: 'text', value: 'The list on this screen is what was really received in the last 30 days. Expected deliveries are not listed: the system does not hold purchase orders yet, so it cannot know what is on its way. Put the purchase order number in the reference box when you receive.' },
        ],
      },
      {
        id: 'receive-one',
        title: 'Receiving One Item',
        blocks: [
          { type: 'steps', items: [
            'Click Receive item',
            'Type the item number (tag) and choose the form: coil, sheet, plate, bar and so on',
            'Type the heat or lot number from the mill certificate. If the heat is on file the grade fills in by itself',
            'Type the weight and any sizes, and choose the location',
            'For customer-owned (toll) material, choose Customer-owned and type the customer name or code exactly as it is on the customer record',
            'Click Receive item',
          ]},
          { type: 'text', value: 'If the heat is not on file, add it first under Heats. Every item must trace back to a heat, so its mill certificate can be found later.' },
        ],
      },
      {
        id: 'receive-file',
        title: 'Receiving Many Items From a File',
        blocks: [
          { type: 'steps', items: [
            'Click Upload file and pick the kind of stock: coils, sheets, plates, bars, plastics or remnants',
            'Download the template, fill in one row for each item, and save it as CSV',
            'Upload the file and review the rows. Rows with missing columns are marked before anything is sent',
            'Click Import',
          ]},
          { type: 'text', value: 'When the import finishes, the screen says how many items were received. Any row that could not be received is listed with its row number and the reason, for example a heat that is not on file or an item number already in use. Fix those rows and upload them again. Rows that were received are not affected. An upload can hold 2,000 rows.' },
        ],
      },
      {
        id: 'rules',
        title: 'What a Receipt Needs',
        blocks: [
          { type: 'bullets', items: [
            'An item number that is not already in use',
            'A heat or lot number that is on file, and a grade that matches the heat',
            'A weight more than zero',
            'A location that is on file and in use',
            'For customer-owned stock, a customer that is on file',
            'A remnant needs its parent item number instead of a heat: it takes its heat, grade and form from the parent',
          ]},
          { type: 'text', value: 'New stock arrives with its inspection status set to pending. Only warehouse, production and quality staff and managers can receive stock.' },
        ],
      },
    ],
  },

  // ─── 17. TIME TRACKING ───────────────────────────────────────────────
  {
    moduleId: 'time-tracking',
    title: 'Time Tracking',
    shortDescription: 'A report of the time recorded on shop floor operations: by entry, by operator and by work center.',
    icon: 'AccessTime',
    roles: ['OPERATOR', 'SHOP_SUPERVISOR', 'BRANCH_MANAGER', 'HR', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/time-tracking'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Time Tracking is a report. It shows the time recorded when operators start, pause and finish operations on the Shop Floor screens. Nothing is entered here: the times come from the shop floor.' },
          { type: 'text', value: 'It does not clock people in and out for payroll, and it does not approve timesheets. If the report cannot load, it says so and shows nothing. It never fills in example hours.' },
        ],
      },
      {
        id: 'read-the-report',
        title: 'Reading the Report',
        blocks: [
          { type: 'steps', items: [
            'Open Time Tracking from the menu under Production',
            'Set the From and To dates. The report starts on the last seven days',
            'Narrow it by location, work center, operator or status if you need to',
            'Time Log Details lists each entry: the job, the operation, the work center, the operator, the status and how long it ran',
            'By Operator and By Work Center add the same entries up for each person and each machine',
            'Export CSV saves the entries on screen to a file',
          ]},
          { type: 'text', value: 'The boxes at the top add up what is on screen: total time, completed entries, entries still running, paused entries and downtime.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'The report is empty', solution: 'Check the dates and filters. Time appears only after an operator has started an operation on the Shop Floor screen.' },
            { problem: 'A time looks too long', solution: 'The operator may not have paused or finished the operation. The time runs until one of those is pressed on the Shop Floor screen.' },
          ]},
        ],
      },
    ],
  },

  // ─── 18. MATERIALS (HEATS & UNITS) ───────────────────────────────────
  {
    moduleId: 'materials',
    title: 'Heats, Grades and Products',
    shortDescription: 'The mill heats stock came from, and the catalog behind every stock item.',
    icon: 'Whatshot',
    roles: ['INVENTORY_MANAGER', 'BUYER', 'QC_MANAGER', 'QC_INSPECTOR', 'RECEIVING_CLERK', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS'],
    routes: ['/heats', '/units'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'A heat is the mill batch number printed on a mill test certificate. Every stock item belongs to one heat, which is how a piece of steel on a truck is traced back to its chemistry and test results. The Heats screen lists every heat on record with its mill, grade, cast date and the number of stock items from it.' },
        ],
      },
      {
        id: 'add-heat',
        title: 'Adding a Heat',
        blocks: [
          { type: 'steps', items: [
            'Open Heats and click Add Heat',
            'Type the heat number exactly as the mill certificate shows it',
            'Choose the mill and the grade, and enter the cast date',
            'Click Add heat. The heat opens, ready for its mill certificate to be attached under Documents',
          ]},
          { type: 'text', value: 'A heat number can be used once. After stock has been received against a heat, its number cannot be changed, because the stock and its paperwork carry that number.' },
        ],
      },
      {
        id: 'heat-screen',
        title: 'Reading a Heat',
        blocks: [
          { type: 'bullets', items: [
            'Overview: mill, grade, cast date, weight, chemistry and mechanical properties as recorded',
            'Stock items: every item received from this heat. Click one to open it',
            'Tests: test results recorded against the heat',
            'Documents: the mill test certificate and other paperwork. Upload a PDF or image here',
          ]},
          { type: 'text', value: 'Where a figure has not been recorded the screen says so. It does not show example values.' },
        ],
      },
      {
        id: 'catalog',
        title: 'Who Keeps Products and Grades',
        blocks: [
          { type: 'text', value: 'Products and grades are kept by managers, the inventory manager and buyers. The quality manager can also keep grades. A buyer can add or describe a product but cannot set or change its list price: list prices are a manager decision, made on the Pricing screen or the product record, and every change is recorded with who made it.' },
        ],
      },
    ],
  },

  // ─── 19. LOGISTICS ───────────────────────────────────────────────────
  {
    moduleId: 'logistics',
    // These screens of the chapter are design samples with example data.
    sampleRoutes: ['/logistics/tracking', '/logistics/dispatch', '/logistics/route-optimization'],
    title: 'Logistics',
    shortDescription: 'Manage outbound shipments, live tracking, dispatch planning, and AI-powered route optimization.',
    icon: 'LocalShipping',
    roles: ['SHIPPING', 'LOGISTICS', 'DISPATCH', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/logistics/shipments', '/logistics/tracking', '/logistics/dispatch', '/logistics/route-optimization'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Logistics is the transportation management hub. It covers four key areas: Shipments (creating and managing outbound loads), Tracking (real-time GPS and status updates), Dispatch Planning (assigning drivers and trucks to routes), and Route Optimization (AI-calculated optimal delivery routes to save fuel and time).' },
        ],
      },
      {
        id: 'shipments',
        title: 'Shipments',
        blocks: [
          { type: 'steps', items: [
            'Click "Shipments" under Logistics in the sidebar.',
            'The shipment list shows all outbound loads with shipment ID, carrier, status, pickup date, and destination.',
            'Click "Create Shipment" to build a new load.',
            'Select the orders/packages to include in the shipment.',
            'Choose the carrier (company truck, LTL, FTL, UPS, FedEx) and enter the trailer/truck number.',
            'Set the pickup date/time and expected delivery date.',
            'Generate the BOL (Bill of Lading) by clicking "Generate BOL." Review and print.',
            'When the truck departs, click "Mark as Shipped." The tracking timeline begins.',
          ]},
        ],
      },
      {
        id: 'tracking',
        title: 'Live Tracking',
        blocks: [
          { type: 'steps', items: [
            'Click "Tracking" under Logistics.',
            'The tracking map shows all active shipments with their current GPS position (for company trucks) or last carrier scan (for third-party carriers).',
            'Click a shipment pin on the map to see details: driver, ETA, stops remaining, and delivery status.',
            'The timeline view below the map shows chronological events: departed, in transit, at stop, delivered.',
            'Click "Notify Customer" to send the customer an email/SMS with a tracking link.',
          ]},
          { type: 'tip', value: 'For third-party carriers (UPS, FedEx, LTL), tracking updates come from the carrier API and may have a 15-30 minute delay.' },
        ],
      },
      {
        id: 'dispatch',
        title: 'Dispatch Planning',
        blocks: [
          { type: 'steps', items: [
            'Click "Dispatch Planning" under Logistics.',
            'The dispatch board shows available drivers, trucks, and pending loads.',
            'Drag loads onto drivers/trucks to build routes.',
            'The system calculates estimated drive time, distance, and delivery windows for each route.',
            'Review the route summary. Adjust stop order if needed by dragging stops up or down.',
            'Click "Confirm Dispatch" to assign the routes. Drivers receive their assignments on the mobile app.',
          ]},
        ],
      },
      {
        id: 'route-optimization',
        title: 'Route Optimization',
        blocks: [
          { type: 'text', value: 'AI-powered route optimization analyzes all pending deliveries and calculates the most efficient routes based on distance, traffic patterns, delivery windows, truck capacity, and driver hours.' },
          { type: 'steps', items: [
            'Click "Route Optimization" under Logistics.',
            'Select the date you want to optimize routes for.',
            'The system loads all pending deliveries for that date and available trucks/drivers.',
            'Click "Optimize Routes." The AI engine calculates optimal route assignments.',
            'Review the suggested routes on the map. Each route is color-coded.',
            'Accept the routes as-is, or manually adjust by moving stops between routes.',
            'Click "Apply & Dispatch" to finalize the optimized routes.',
          ]},
          { type: 'tip', value: 'Run route optimization the evening before to give drivers time to review their routes. Re-optimize in the morning if there are last-minute changes.' },
        ],
      },
    ],
  },

  // ─── 20. COMMERCIAL ──────────────────────────────────────────────────
  {
    moduleId: 'commercial',
    title: 'Commercial',
    shortDescription: 'RFQs & Quotes and All Orders for the order pipeline, and Demand Shaping for AI-driven demand analysis.',
    icon: 'BusinessCenter',
    roles: ['CSR', 'SALES_REP', 'BRANCH_MANAGER', 'SALES_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/sales/rfq-inbox', '/orders', '/commercial/demand-shaping'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Commercial module is where sales and operations manage the order pipeline. RFQs & Quotes takes requests to quotes to orders, and All Orders lists every order from every channel (phone, online, POS, mobile rep). Demand Shaping uses AI to analyze ordering patterns and suggest pricing or promotion strategies to smooth demand peaks and fill capacity valleys.' },
        ],
      },
      {
        id: 'orderhub',
        title: 'Requests, quotes and orders',
        blocks: [
          { type: 'steps', items: [
            'Open "RFQs & Quotes" under Sales to take a customer\'s request, price it and turn an accepted quote into a sales order.',
            'Open "All Orders" under Orders for every order from every channel (phone, web, counter, mobile rep).',
            'The old OrderHub address now opens RFQs & Quotes: there is one request-to-order console, and its orders are the real sales orders.',
          ]},
        ],
      },
      {
        id: 'demand-shaping',
        title: 'Demand Shaping',
        blocks: [
          { type: 'text', value: 'Demand Shaping analyzes historical ordering patterns to identify trends, seasonality, and demand peaks. It suggests actions to smooth demand — like promotions during slow periods or surcharges during peak times — to optimize capacity utilization.' },
          { type: 'text', value: 'How busy a branch is, is worked out from its plan each time it is asked, never typed in. Booked hours are the unfinished plan steps with a start and an end inside the next 7 days, at no more than 10 hours a day each. Capacity is the branch\'s active machines times 10 hours times 5 working days. A branch with no active machine has no load figure, and nothing is suggested from it. Plan steps with no times on file are not counted as booked hours; they are shown as unscheduled.' },
          { type: 'steps', items: [
            'Click "Demand Shaping" under Commercial.',
            'The dashboard shows a demand heat map by product category and week.',
            'Red zones are peak demand periods. Blue zones are low demand. Green is balanced.',
            'Click a zone to see which products and customers drive that demand.',
            'The "Suggestions" panel offers AI-recommended actions: promotional pricing, lead time adjustments, or capacity reallocation.',
            'Approve or dismiss each suggestion. Approved actions are routed to the responsible team (pricing, scheduling).',
          ]},
        ],
      },
    ],
  },

  // ─── 21. CUSTOMERS ───────────────────────────────────────────────────
  {
    moduleId: 'customers',
    title: 'Customer Management',
    shortDescription: 'Customer directory with full account details, contact info, pricing tiers, order history, and preference memory.',
    icon: 'People',
    roles: ['CSR', 'SALES_REP', 'SALES_MANAGER', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/customers', '/customers/preferences'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Customer Management is the CRM (Customer Relationship Management) hub. The Customer Directory stores every customer account with contacts, addresses, pricing tier, credit terms, and order history. Preference Memory remembers each customer\'s specific preferences — favorite products, preferred processing specs, delivery instructions, packaging requirements — so you can serve them faster and more accurately.' },
        ],
      },
      {
        id: 'customer-directory',
        title: 'Customer Directory',
        blocks: [
          { type: 'steps', items: [
            'Click "Customer Directory" under Customers in the sidebar.',
            'The directory lists all customer accounts with name, account number, city, pricing tier, and last order date.',
            'Use the search bar to find a customer by name, account number, phone, or email.',
            'Click a customer to open their profile with tabs: Overview, Contacts, Addresses, Orders, Documents, Preferences.',
            'On the Overview tab, see account status, credit limit, balance, pricing tier, and assigned sales rep.',
            'On the Contacts tab, add or edit contact people (buyer, AP contact, shipping contact).',
            'On the Addresses tab, manage ship-to and bill-to addresses.',
            'On the Orders tab, see full order history with filters for date range, status, and product.',
          ]},
        ],
      },
      {
        id: 'add-customer',
        title: 'How to Add a New Customer',
        blocks: [
          { type: 'steps', items: [
            'From the Customer Directory, click "Add Customer."',
            'Enter the company name, account type (Commercial, Contractor, Walk-In, Government), and tax ID.',
            'Add the primary contact: name, phone, email, title.',
            'Enter the billing address and at least one ship-to address.',
            'A manager sets the pricing tier (A, B, C or D) and the credit limit under Customers > Preferences.',
            'Set credit terms (COD, Net 15, Net 30, Net 45) and credit limit.',
            'Assign a sales rep from the dropdown.',
            'Click "Save Customer." The account is active and ready for orders.',
          ]},
          { type: 'tip', value: 'For walk-in or cash customers, use the "Walk-In" account type. This sets terms to COD and skips the credit check on orders.' },
        ],
      },
      {
        id: 'preference-memory',
        title: 'Preference Memory',
        blocks: [
          { type: 'text', value: 'Preference Memory stores customer-specific preferences so your team can provide consistent, personalized service across every interaction.' },
          { type: 'steps', items: [
            'Click "Preference Memory" under Customers.',
            'Search for a customer or browse recent accounts.',
            'Click a customer to see their preference profile.',
            'Preferences include: favorite products, standard dimensions, preferred processing operations, packaging requirements, delivery instructions, and communication preferences.',
            'Add a new preference by clicking "Add Preference" — choose the category and enter the details.',
            'When a CSR takes an order for this customer, preferences auto-display as suggestions in the order intake form.',
          ]},
          { type: 'do-dont', dos: [
            'Update preferences after every order if the customer mentions something new',
            'Note delivery instructions like "call before delivery" or "use rear dock"',
            'Record preferred dimensions for repeat products',
          ], donts: [
            'Store sensitive personal information (SSN, personal financial data) in preferences',
            'Override customer preferences without confirming with the customer first',
          ]},
        ],
      },
    ],
  },

  // ─── 22. SALES & QUOTING ─────────────────────────────────────────────
  {
    moduleId: 'sales-quoting',
    title: 'Sales & Quoting',
    shortDescription: 'Manage RFQs, build quotes, track sales performance, and provide a customer-facing quote portal.',
    icon: 'RequestQuote',
    roles: ['SALES_REP', 'SALES_MANAGER', 'CSR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/sales/rfq-inbox', '/sales/dashboard'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Sales & Quoting covers the pre-order pipeline: receiving RFQs (Requests for Quote), building quotes with accurate pricing, tracking quote conversion rates, and monitoring overall sales performance. RFQs & Quotes holds every quote request and the quotes sent for it. The Sales Dashboard shows KPIs like revenue, quote win rate, and pipeline value.' },
        ],
      },
      {
        id: 'rfq-inbox',
        title: 'RFQs & Quotes',
        blocks: [
          { type: 'steps', items: [
            'Click "RFQs & Quotes" under Sales & Pricing in the sidebar.',
            'Click "New RFQ" when a customer asks for a price. Pick the customer and list what they want with quantities.',
            'Open the RFQ and click "Price this RFQ". Enter a price for each line. The total is worked out for you. A quote is valid for 30 days unless you set another date.',
            'Send the quote to the customer yourself, then click "Mark as sent". The system does not email quotes.',
            'When the customer says yes, click "Customer accepted: create order". This creates a confirmed sales order with the quoted prices and closes any other quotes on that RFQ.',
            'If the customer says no, click "Lost". You can quote the same RFQ again while it is still open.',
          ]},
          { type: 'tip', value: 'A quote past its valid-until date cannot be accepted. Create a new quote with current prices.' },
        ],
      },
      {
        id: 'invoices-payments',
        title: 'Invoices, Payments and Credits',
        blocks: [
          { type: 'steps', items: [
            'An invoice is created automatically when a shipment is dispatched, for what was shipped.',
            'Click "Invoices" under Orders to see them. Open one and click "Record payment" when the customer pays. Part payments are fine.',
            'A manager can issue a credit, record a refund, or cancel an invoice that has no payments.',
          ]},
        ],
      },
      {
        id: 'returns',
        title: 'Customer Returns',
        blocks: [
          { type: 'steps', items: [
            'Click "Returns" under Orders, then "New return". Enter the sales order number.',
            'Enter how much is coming back on each line and choose "Put back in stock" or "Scrap". Give the reason.',
            'When the material is on the dock, click "Receive". Restocked material goes back on hand and the customer is credited for what was invoiced.',
          ]},
        ],
      },
      {
        id: 'sales-dashboard',
        title: 'Sales Dashboard',
        blocks: [
          { type: 'steps', items: [
            'Click "Sales Dashboard" under Sales & Pricing.',
            'Choose the period at the top: Today, This Week, This Month or This Quarter.',
            'The top row counts the pipeline: new RFQs, quotes being written, quotes waiting on the customer, quotes won, quotes lost or expired, and the value of open quotes.',
            'The Results row shows the win rate, the time from an RFQ to its first quote, and the share of RFQs that became orders.',
            '"Latest quotes" lists the most recent quotes with their customer, value and status.',
            '"Quotes won by person" ranks each person by quotes won, value won and win rate for the period.',
            'A warning bar appears when RFQs are waiting for a quote or quotes are about to expire.',
            'Click "Refresh" to recount, or "RFQs & Quotes" to go to the working list.',
          ]},
          { type: 'tip', value: 'Every figure is counted from the RFQs, quotes and orders in the system. Average margin shows "Not available" because product costs are not recorded yet.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'RFQ not in the list', solution: 'RFQs are entered by hand with "New RFQ". They are not read from email.' },
            { problem: 'Quote pricing seems wrong', solution: 'Check the customer\'s pricing tier in their profile. Also verify the product base price and any active price overrides. Quote prices are typed in by the person quoting.' },
            { problem: 'Can\'t convert quote to order', solution: 'The quote may have expired. Check the validity date. If expired, you\'ll need to re-quote. Also check customer credit status — orders won\'t create if the customer is on credit hold.' },
          ]},
        ],
      },
    ],
  },

  // ─── 23. MOBILE REP ──────────────────────────────────────────────────
  {
    moduleId: 'mobile-rep',
    title: 'Sales Rep Mobile',
    shortDescription: 'Phone-sized order entry, stock lookup and order list for outside sales reps.',
    icon: 'PhoneAndroid',
    roles: ['SALES_REP', 'SALES_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/mobile-rep'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Sales Rep Mobile is a phone-sized set of screens for outside sales reps. A rep can find a customer, look up live stock at any branch, enter an order at the customer\'s own price and send it to the office, and see the orders they have entered.' },
        ],
      },
      {
        id: 'using-mobile-rep',
        title: 'How to Use Sales Rep Mobile',
        blocks: [
          { type: 'steps', items: [
            'Click "Sales Rep Mobile" under Order Intake in the sidebar (or bookmark the /mobile-rep address on your phone).',
            'The home screen shows your own numbers: orders entered today, drafts, month to date and open quotes.',
            'Tap "New Order" and search for the customer by name or account code.',
            'Search for each product and enter the quantity. The price shown is the customer\'s own price for their pricing tier.',
            'Tap "Review" to check the lines and the total, then "Submit". The order gets its real order number and appears in the office order list under your name.',
            'Tap "Inventory" to look up live stock by product, grade or size at any branch.',
            'Tap "My Orders" to see the orders you entered and their status. An order that has not started production can be cancelled there.',
          ]},
          { type: 'warning', value: 'Sales Rep Mobile needs a connection. If an order cannot be sent, the screen says so and nothing is saved, so submit it again when you have signal.' },
          { type: 'tip', value: 'The delivery date preview is a guide only. Confirm the date with the branch before promising it to the customer.' },
        ],
      },
    ],
  },

  // ─── 24. QUALITY & COMPLIANCE ─────────────────────────────────────────
  {
    moduleId: 'quality-compliance',
    // Every screen of this chapter is a design sample with example data (qa/tools/phase12-manual.mjs keeps this true).
    sample: true,
    title: 'Quality & Compliance',
    shortDescription: 'QA/QC inspection management and material provenance tracking for regulatory compliance.',
    icon: 'VerifiedUser',
    roles: ['QA', 'QC_INSPECTOR', 'QA_MANAGER', 'COMPLIANCE', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/qaqc', '/provenance'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Quality & Compliance is the umbrella module for all QA/QC activities and regulatory compliance. QA/QC handles inspection plans, hold/release decisions, and quality certifications. Provenance tracks the origin and chain of custody of materials to satisfy regulatory requirements (Buy America, DFARS, ITAR, EN 10204, etc.).' },
        ],
      },
      {
        id: 'qaqc',
        title: 'QA/QC',
        blocks: [
          { type: 'steps', items: [
            'Click "QA/QC" under Quality & Compliance in the sidebar.',
            'The QA dashboard shows items pending inspection, items on hold, and recent pass/fail rates.',
            'Click "Pending Inspections" to see the inspection queue.',
            'Select an item to inspect. The inspection form loads with the inspection plan (what to check, tolerances, pass/fail criteria).',
            'Enter measurements, observations, and pass/fail results for each checkpoint.',
            'If all checkpoints pass, click "Release" — the item moves forward to the next stage.',
            'If any checkpoint fails, click "Hold" and select the disposition: Rework, Scrap, Use As-Is (requires approval), or Return to Supplier.',
            'Attach photos, measurement data, or documents as evidence.',
          ]},
          { type: 'warning', value: 'Never release material that fails a critical checkpoint without documented engineering approval. "Use As-Is" dispositions require QA Manager sign-off.' },
        ],
      },
      {
        id: 'provenance',
        title: 'Provenance / Chain of Custody',
        blocks: [
          { type: 'text', value: 'Provenance tracks where materials came from and validates compliance with domestic sourcing requirements.' },
          { type: 'steps', items: [
            'Click "Provenance" under Quality & Compliance.',
            'The provenance dashboard shows all materials with their origin status: Verified, Pending, or Exception.',
            'Click a material to see its full provenance chain: country of melt, country of manufacture, mill, distributor, and your service center.',
            'For Buy America orders, the system automatically flags materials that don\'t meet domestic sourcing requirements.',
            'Upload supporting documents (mill certs, customs declarations, supplier attestations) to verify provenance.',
            'Generate a provenance report for a specific order or shipment by clicking "Generate Report."',
          ]},
        ],
      },
    ],
  },

  // ─── 25. SUPPLIER QUALITY MANAGEMENT ──────────────────────────────────
  {
    moduleId: 'supplier-quality',
    // Every screen of this chapter is a design sample with example data (qa/tools/phase12-manual.mjs keeps this true).
    sample: true,
    title: 'Supplier Quality Management',
    shortDescription: 'Full SQM suite — inbound receiving inspection, IQC, nonconformances, SCAR management, and supplier scorecards.',
    icon: 'Assessment',
    roles: ['QA', 'QC_INSPECTOR', 'QA_MANAGER', 'PURCHASING', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/sqm/receiving', '/sqm/inspections', '/sqm/snc', '/sqm/scar', '/sqm/scorecards', '/sqm/suppliers'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Important: the Supplier Quality screens are design samples. They show example suppliers, inspections and scores, not your records, and nothing entered on them is saved. Each screen carries a notice saying so. Record real receipts on the Receiving screen, and put real stock on hold from its Inventory screen.' },
          { type: 'text', value: 'Supplier Quality Management (SQM) tracks the quality of materials received from suppliers. It includes six sub-modules: Inbound Receiving inspection, IQC (Incoming Quality Control) inspections, SNC (Supplier Nonconformance) tracking, SCAR (Supplier Corrective Action Request) management, Scorecards for rating supplier performance, and a Supplier directory.' },
        ],
      },
      {
        id: 'inbound-receiving',
        title: 'Inbound Receiving Inspection',
        blocks: [
          { type: 'steps', items: [
            'Click "Inbound Receiving" under Supplier Quality in the sidebar.',
            'The queue shows recently received shipments pending quality inspection.',
            'Click a shipment to start the receiving inspection.',
            'Verify: correct material grade, dimensions within tolerance, surface condition acceptable, heat numbers match MTR.',
            'Record inspection results for each line item: Pass, Fail, or Conditional Accept.',
            'If Pass — material is released to inventory.',
            'If Fail — material is quarantined. A Supplier Nonconformance (SNC) is auto-created.',
            'If Conditional Accept — material is released with a note, and the supplier is notified of the deviation.',
          ]},
        ],
      },
      {
        id: 'iqc-inspections',
        title: 'IQC Inspections',
        blocks: [
          { type: 'text', value: 'IQC (Incoming Quality Control) inspections are detailed quality checks performed on incoming materials based on predefined inspection plans.' },
          { type: 'steps', items: [
            'Click "IQC Inspections" under Supplier Quality.',
            'The inspection queue shows materials awaiting IQC based on the inspection sampling plan (every lot, skip-lot, or random).',
            'Select a lot to inspect. The inspection form loads with checkpoints from the quality plan.',
            'Perform measurements (thickness, hardness, surface roughness, chemistry spot-check) and enter results.',
            'The system auto-compares results against specification tolerances and highlights any out-of-spec values.',
            'Submit the inspection. Pass results release the material; fail results create an SNC.',
          ]},
        ],
      },
      {
        id: 'snc',
        title: 'Supplier Nonconformances (SNC)',
        blocks: [
          { type: 'steps', items: [
            'Click "Nonconformances" under Supplier Quality.',
            'The SNC list shows all open and recent nonconformances with supplier, material, severity, and status.',
            'Click an SNC to see details: what failed, inspection data, photos, and affected material.',
            'Assign a disposition: Return to Supplier, Rework, Scrap, or Use As-Is (with approval).',
            'If the issue is significant or recurring, escalate to a SCAR by clicking "Escalate to SCAR."',
            'Track the SNC through resolution. Close it when the disposition is complete.',
          ]},
        ],
      },
      {
        id: 'scar',
        title: 'SCAR Management',
        blocks: [
          { type: 'text', value: 'A SCAR (Supplier Corrective Action Request) is a formal request to a supplier to investigate a quality problem, identify the root cause, and implement corrective actions to prevent recurrence.' },
          { type: 'steps', items: [
            'Click "SCAR Management" under Supplier Quality.',
            'Click "Create SCAR" or escalate from an existing SNC.',
            'Fill in the problem description, affected material/lots, impact, and required response date.',
            'Send the SCAR to the supplier. They receive a notification and can respond through the portal.',
            'Review the supplier\'s response: root cause analysis, containment actions, and permanent corrective actions.',
            'Approve or reject the response. If rejected, send it back with feedback.',
            'Verify corrective action effectiveness over the follow-up period (30, 60, 90 days).',
            'Close the SCAR when corrective actions are verified effective.',
          ]},
        ],
      },
      {
        id: 'scorecards',
        title: 'Supplier Scorecards',
        blocks: [
          { type: 'steps', items: [
            'Click "Scorecards" under Supplier Quality.',
            'Each supplier has a scorecard showing quality metrics: inspection pass rate, on-time delivery %, SNC count, SCAR count, and overall score.',
            'Scores are calculated automatically from receiving, IQC, and SNC data.',
            'Click a supplier scorecard to see trend charts over the last 12 months.',
            'Use the "Compare" feature to rank suppliers side by side.',
            'Export scorecards as PDF for supplier review meetings.',
          ]},
        ],
      },
      {
        id: 'suppliers',
        title: 'Supplier Directory',
        blocks: [
          { type: 'steps', items: [
            'Click "Suppliers" under Supplier Quality.',
            'The directory lists all approved suppliers with name, products supplied, quality score, and status (Active, Probation, Inactive).',
            'Click a supplier to see their profile: contact info, certifications, approved products, quality history, and open SCARs.',
            'To add a new supplier, click "Add Supplier" and complete the qualification form.',
            'Set the inspection level for the supplier: Level 1 (every lot), Level 2 (sampling), Level 3 (skip-lot).',
          ]},
        ],
      },
    ],
  },

  // ─── 26. CUSTOMER QUALITY ─────────────────────────────────────────────
  {
    moduleId: 'customer-quality',
    // These screens of the chapter are design samples with example data.
    sampleRoutes: ['/customer-quality/claims', '/customer-quality/car'],
    title: 'Customer Quality',
    shortDescription: 'Handle customer claims, RMAs, corrective actions, and credit/refund approvals.',
    icon: 'SupportAgent',
    roles: ['CSR', 'QA', 'QA_MANAGER', 'BRANCH_MANAGER', 'FINANCE', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/customer-quality/claims', '/customer-quality/rma', '/customer-quality/car', '/customer-quality/credits'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Customer Quality manages quality issues reported by customers. It covers four workflows: Claims Inbox (receiving and triaging customer complaints), RMA (Return Material Authorization) for handling returns, CAR (Corrective Action Reports) for investigating root causes, and Credits & Approvals for issuing refunds or credits.' },
        ],
      },
      {
        id: 'claims-inbox',
        title: 'Claims Inbox',
        blocks: [
          { type: 'steps', items: [
            'Click "Claims Inbox" under Customer Quality in the sidebar.',
            'The inbox shows all open customer claims with claim number, customer, date, product, issue type, and status.',
            'To log a new claim, click "New Claim."',
            'Select the customer and the order/shipment the claim is against.',
            'Choose the issue type: Dimensional Error, Wrong Grade, Damage, Surface Defect, Processing Error, Shortage, or Other.',
            'Enter the claim description and attach photos or documents from the customer.',
            'Assign the claim to a QA investigator.',
            'The investigator reviews the claim, checks production records, and determines the disposition.',
          ]},
        ],
      },
      {
        id: 'rma',
        title: 'RMA Management',
        blocks: [
          { type: 'steps', items: [
            'Click "RMA Management" under Customer Quality. The cards count the returns at each stage; click one to list only those.',
            'Click "New RMA", find the sales order, and enter the quantity coming back on each line (never more than shipped) and what to do with it when it arrives: put back in stock, hold for inspection, or scrap. Give the reason and click "Authorize return".',
            'When the material arrives, open the RMA and click "Receive". Enter what came back on each line. Restocked material goes back into the stock item it shipped from; material for inspection comes back on hold.',
            'The customer is credited for what was invoiced on the quantity received, and the credit memo is listed on the RMA.',
            'For material on hold, click "Record inspection": passed puts it back in stock, failed scraps it (say why).',
            'If a return was received without its credit, it waits at "credit not issued": click "Issue the credit", or "Credit given another way" with how it was settled.',
          ]},
        ],
      },
      {
        id: 'car',
        title: 'CAR Management (Corrective Action)',
        blocks: [
          { type: 'text', value: 'A CAR (Corrective Action Report) documents the root cause investigation and corrective actions taken to prevent the quality issue from recurring.' },
          { type: 'steps', items: [
            'Click "CAR Management" under Customer Quality.',
            'CARs are created from claims that indicate a systemic issue (not a one-off).',
            'Click "Create CAR" and link it to one or more claims.',
            'Fill in the root cause analysis: what happened, why, and what process or control failed.',
            'Define corrective actions: what will change, who is responsible, and by when.',
            'Track implementation of each corrective action to completion.',
            'After the corrective actions are in place, monitor for recurrence over 30-90 days.',
            'Close the CAR when effectiveness is verified.',
          ]},
        ],
      },
      {
        id: 'credits',
        title: 'Credits & Approvals',
        blocks: [
          { type: 'steps', items: [
            'Click "Credits & Approvals" under Customer Quality. The cards count the requests waiting, approved, rejected and withdrawn; click one to list them.',
            'Click "New credit request", find the invoice, and enter the amount (never more than is left to credit on it), the reason and an explanation. A claim number and a return can be linked.',
            'Who approves depends on the amount: up to $1,000 anyone who may issue credits; up to $10,000 the credit manager, a branch or operations manager or above; more than $10,000 the CFO or the executive. Nobody approves their own request.',
            'Open a request to decide it. "Approve and post" issues the credit memo against the invoice and posts it to the ledger. "Reject" needs a reason. "Withdraw" takes back a request still waiting.',
            'Each request keeps its decisions: who, when and with what comments.',
          ]},
        ],
      },
    ],
  },

  // ─── 27. CONTRACTOR PORTAL ────────────────────────────────────────────
  {
    moduleId: 'contractor-portal',
    // Every screen of this chapter is a design sample with example data (qa/tools/phase12-manual.mjs keeps this true).
    sample: true,
    title: 'Contractor Portal',
    shortDescription: 'Visitor and contractor management — kiosk check-in, pre-registration, active visitor tracking, and contractor registry.',
    icon: 'Badge',
    roles: ['SECURITY', 'RECEPTION', 'EHS', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/contractors/active', '/contractors/registry', '/contractors/invitations', '/contractors/kiosk'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Contractor Portal manages all visitors and contractors who enter your facility. It ensures that every visitor is registered, has completed required safety briefings, holds valid certifications, and is accounted for while on-site. The module includes four sub-pages: Active Visitors (who\'s on-site now), Contractor Registry (approved contractor companies), Pre-Registration (invitations sent before arrival), and Check-In Kiosk (self-service arrival).' },
        ],
      },
      {
        id: 'check-in-kiosk',
        title: 'Check-In Kiosk',
        blocks: [
          { type: 'text', value: 'The kiosk is a tablet or terminal at the entrance where visitors check themselves in.' },
          { type: 'steps', items: [
            'Visitor taps "Check In" on the kiosk screen.',
            'If pre-registered, they enter their name or scan the QR code from their invitation email.',
            'If a walk-in, they enter their name, company, purpose of visit, and who they\'re visiting.',
            'The system checks if they need a safety briefing. If required, a short video or acknowledgment plays.',
            'The visitor confirms they agree to site rules and safety requirements.',
            'A visitor badge prints automatically with their name, photo (from webcam), company, host, and badge expiry time.',
            'The host is notified by email/SMS that their visitor has arrived.',
          ]},
          { type: 'warning', value: 'Contractors performing hot work, confined space entry, or working at heights MUST have valid permits before being allowed past the kiosk. The system checks this automatically.' },
        ],
      },
      {
        id: 'active-visitors',
        title: 'Active Visitors',
        blocks: [
          { type: 'steps', items: [
            'Click "Active Visitors" under Contractor Portal in the sidebar.',
            'The live board shows everyone currently checked in: name, company, host, check-in time, and area.',
            'In an emergency evacuation, use this screen as the accountability roster.',
            'Click a visitor to see their details, safety briefing status, and certifications.',
            'To manually check out a visitor, click "Check Out" on their row.',
            'Visitors who exceed their badge expiry time are highlighted in yellow for follow-up.',
          ]},
          { type: 'tip', value: 'Display the Active Visitors board on a monitor at the front desk and at the emergency muster point for real-time awareness.' },
        ],
      },
      {
        id: 'pre-registration',
        title: 'Pre-Registration / Invitations',
        blocks: [
          { type: 'steps', items: [
            'Click "Pre-Registration" under Contractor Portal.',
            'Click "Invite Visitor" to send a pre-registration invitation.',
            'Enter the visitor\'s name, email, company, purpose, and expected arrival date/time.',
            'Select the host (the employee they\'re visiting).',
            'The visitor receives an email with a QR code and any pre-arrival requirements (safety video, documents to bring).',
            'When they arrive at the kiosk, they scan the QR code for fast check-in.',
          ]},
        ],
      },
      {
        id: 'contractor-registry',
        title: 'Contractor Registry',
        blocks: [
          { type: 'steps', items: [
            'Click "Contractor Registry" under Contractor Portal.',
            'The registry lists all approved contractor companies with name, services, insurance expiry, and status.',
            'Click a contractor to see their profile: company details, insurance certificates, worker certifications, and visit history.',
            'To add a new contractor company, click "Add Contractor" and enter their details.',
            'Upload insurance certificates and set expiry alerts so you\'re notified before coverage lapses.',
            'Workers from this company can be pre-approved for site access once the contractor is in the registry.',
          ]},
        ],
      },
    ],
  },

  // ─── 28. TRAINING ENGINE ──────────────────────────────────────────────
  {
    moduleId: 'training-engine',
    // Every screen of this chapter is a design sample with example data (qa/tools/phase12-manual.mjs keeps this true).
    sample: true,
    title: 'Training Engine',
    shortDescription: 'Manage training programs, course catalog, employee certifications, and competency tracking.',
    icon: 'School',
    roles: ['HR', 'TRAINING_MANAGER', 'SHOP_SUPERVISOR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/training/dashboard', '/training/courses', '/training/my-certs', '/training/matrix'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Training Engine manages your workforce training and certification programs. It includes a training dashboard with compliance status, a course catalog for available training programs, individual certification tracking, and a competency matrix showing which employees are qualified for which tasks.' },
        ],
      },
      {
        id: 'training-dashboard',
        title: 'Training Dashboard',
        blocks: [
          { type: 'steps', items: [
            'Click "Training Dashboard" under Training Engine in the sidebar.',
            'The dashboard shows compliance overview: percentage of employees with current certifications, expiring soon, and overdue.',
            'Red badges indicate overdue certifications that require immediate attention.',
            'Yellow badges indicate certifications expiring within 30 days.',
            'Click a category (Safety, Equipment Operation, Quality, Compliance) to drill down into specific training status.',
            'The "Upcoming Training" panel shows scheduled training sessions with date, trainer, and enrolled employees.',
          ]},
        ],
      },
      {
        id: 'course-catalog',
        title: 'Course Catalog',
        blocks: [
          { type: 'steps', items: [
            'Click "Course Catalog" under Training Engine.',
            'Browse available courses by category: Safety, Equipment Operation, Quality Procedures, Regulatory Compliance, Software Training.',
            'Click a course to see its details: description, duration, format (classroom, online, hands-on), prerequisites, and recertification interval.',
            'To enroll employees, click "Enroll" and select the employees from the dropdown.',
            'Set the training date and send enrollment notifications.',
            'To create a new course, click "Add Course" and fill in the course template.',
          ]},
        ],
      },
      {
        id: 'my-certs',
        title: 'My Certifications',
        blocks: [
          { type: 'text', value: 'Individual employees can view their own certification status here.' },
          { type: 'steps', items: [
            'Click "My Certifications" under Training Engine.',
            'See a list of all your certifications with status: Current, Expiring Soon, Expired.',
            'Click a certification to see details: completion date, expiry date, trainer, and certificate document.',
            'If a recertification is due, the "Schedule Recertification" button appears — click it to request a training slot.',
            'Download your certification documents by clicking "Download Certificate."',
          ]},
        ],
      },
      {
        id: 'competency-matrix',
        title: 'Competency Matrix',
        blocks: [
          { type: 'text', value: 'The competency matrix is a grid showing employees versus skills/certifications. It helps supervisors quickly see who is qualified for what.' },
          { type: 'steps', items: [
            'Click "Competency Matrix" under Training Engine.',
            'The matrix displays employees as rows and competencies/certifications as columns.',
            'Green = certified and current. Yellow = expiring soon. Red = expired or missing. Gray = not applicable.',
            'Use the department/shift filter to narrow the view to your team.',
            'Click any cell to see the certification detail for that employee-competency combination.',
            'Export the matrix as PDF or CSV for offline review.',
          ]},
          { type: 'tip', value: 'Use the competency matrix when planning shift assignments to ensure every shift has operators certified for all required equipment.' },
        ],
      },
    ],
  },

  // ─── 29. PRODUCTION QUALITY ───────────────────────────────────────────
  {
    moduleId: 'production-quality',
    // Every screen of this chapter is a design sample with example data (qa/tools/phase12-manual.mjs keeps this true).
    sample: true,
    title: 'Production Quality',
    shortDescription: 'In-process quality inspections, SPC charting, NCR management, and full production traceability.',
    icon: 'FactCheck',
    roles: ['QA', 'QC_INSPECTOR', 'QA_MANAGER', 'SHOP_SUPERVISOR', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/production-quality/dashboard', '/production-quality/inspections', '/production-quality/ncr', '/production-quality/spc', '/production-quality/trace'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Important: the five Production Quality screens are design samples. They show example inspections, charts and reports, not your records, and nothing entered on them is saved. Each screen carries a notice saying so. Real inspections of finished jobs are done on the QC Inspections screen.' },
          { type: 'text', value: 'Production Quality monitors quality during the manufacturing process — not just at receiving (SQM) or at final shipment, but while work is happening on the shop floor. It includes a quality dashboard, in-process inspection execution, NCR (Non-Conformance Report) management, SPC (Statistical Process Control) charts for monitoring process capability, and traceability for linking inputs to outputs.' },
        ],
      },
      {
        id: 'quality-dashboard',
        title: 'Quality Dashboard',
        blocks: [
          { type: 'steps', items: [
            'Click "Quality Dashboard" under Production Quality in the sidebar.',
            'The dashboard displays: first-pass yield, scrap rate, NCR count, inspection pass rate, and SPC alarm count.',
            'Use the time range selector to view trends by day, week, month, or quarter.',
            'Click any KPI card to drill down into details (e.g., click scrap rate to see scrap by product, machine, or shift).',
            'The "Alerts" panel highlights SPC alarms, overdue inspections, and open NCRs requiring action.',
          ]},
        ],
      },
      {
        id: 'inspections',
        title: 'In-Process Inspections',
        blocks: [
          { type: 'steps', items: [
            'Click "Inspections" under Production Quality.',
            'The inspection queue shows jobs with pending in-process inspection points.',
            'Click a job to open its inspection form. The form is auto-generated from the inspection plan attached to the product/process.',
            'Enter measurements at each checkpoint (e.g., cut length, bend angle, surface finish, hardness).',
            'The system compares your measurements against the spec limits and shows pass/fail in real time.',
            'If all checkpoints pass, click "Accept" to release the job for the next operation.',
            'If any checkpoint fails, click "Hold" and create an NCR.',
            'Attach photos, gauge calibration records, or other evidence to the inspection record.',
          ]},
        ],
      },
      {
        id: 'ncr',
        title: 'NCR Management',
        blocks: [
          { type: 'text', value: 'An NCR (Non-Conformance Report) documents any product or process deviation from specification.' },
          { type: 'steps', items: [
            'Click "NCR Management" under Production Quality.',
            'The NCR list shows all open, pending, and recently closed NCRs.',
            'To create a new NCR, click "New NCR" and link it to the job, operation, and inspection that found the issue.',
            'Describe the non-conformance: what failed, how it was detected, and the severity (Minor, Major, Critical).',
            'Assign a disposition: Rework, Scrap, Use As-Is (with engineering approval), or Return to Previous Operation.',
            'If rework, create a rework job order and link it to the NCR.',
            'Track the NCR through resolution. Record the corrective action taken.',
            'Close the NCR when the disposition is complete and verified.',
          ]},
          { type: 'warning', value: 'Critical NCRs require immediate containment. All potentially affected material must be quarantined until the scope of the issue is determined.' },
        ],
      },
      {
        id: 'spc',
        title: 'SPC Charts',
        blocks: [
          { type: 'text', value: 'SPC (Statistical Process Control) charts monitor process stability by plotting measurement data over time against control limits.' },
          { type: 'steps', items: [
            'Click "SPC Charts" under Production Quality.',
            'Select the process, machine, or product to monitor from the dropdown.',
            'The chart displays data points over time with upper and lower control limits (UCL/LCL) and the center line.',
            'Green points are in control. Yellow points are warning zone (between 1σ and 2σ from center). Red points are out of control.',
            'The system automatically detects SPC rule violations (e.g., 7 consecutive points above/below center, 2 of 3 points beyond 2σ).',
            'When an alarm triggers, click it to see the rule violated and suggested investigation actions.',
            'Use the "Capability" tab to see Cp and Cpk values for the selected process.',
          ]},
          { type: 'tip', value: 'SPC is most valuable when data is collected consistently. Make sure operators record measurements at every required inspection point to keep charts meaningful.' },
        ],
      },
      {
        id: 'traceability',
        title: 'Production Traceability',
        blocks: [
          { type: 'steps', items: [
            'Click "Traceability" under Production Quality.',
            'Search by job number, unit ID, heat number, or order number.',
            'The traceability tree shows the complete genealogy: input materials → processing operations → output pieces → packaging → shipment.',
            'Click any node to see its detail: timestamps, operators, machines, inspection results.',
            'Use "Forward Trace" to find all output pieces and customers affected by a specific input material.',
            'Use "Backward Trace" to find all input materials and sources for a specific output piece.',
            'Export the traceability report as PDF for customer requests or regulatory audits.',
          ]},
        ],
      },
    ],
  },

  // ─── 30. MAINTENANCE ──────────────────────────────────────────────────
  {
    moduleId: 'maintenance',
    // These screens of the chapter are design samples with example data.
    sampleRoutes: ['/maintenance/dashboard', '/maintenance/pm-schedules', '/maintenance/parts'],
    title: 'Maintenance',
    shortDescription: 'Equipment maintenance management — work orders, PM schedules, asset registry, and spare parts inventory.',
    icon: 'Build',
    roles: ['MAINTENANCE', 'MAINTENANCE_MANAGER', 'SHOP_SUPERVISOR', 'PLANT_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/maintenance/dashboard', '/maintenance/work-orders', '/maintenance/assets', '/maintenance/pm-schedules', '/maintenance/parts'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Maintenance manages all equipment upkeep activities. It includes a maintenance dashboard for KPIs, a work order system for reactive and planned repairs, a PM (Preventive Maintenance) scheduler, an asset registry for tracking all equipment, and a spare parts inventory. The goal is to maximize equipment uptime and minimize unplanned breakdowns.' },
        ],
      },
      {
        id: 'maintenance-dashboard',
        title: 'Maintenance Dashboard',
        blocks: [
          { type: 'steps', items: [
            'Click "Maintenance Dashboard" under Maintenance in the sidebar.',
            'The dashboard shows KPIs: overall equipment availability, open work orders, overdue PMs, MTBF (mean time between failures), and MTTR (mean time to repair).',
            'Red indicators show critical issues: equipment down, overdue PMs past threshold, or safety-related work orders.',
            'Click any KPI to drill down into the underlying data.',
            'The "Today\'s Schedule" panel shows maintenance tasks scheduled for today with assigned technicians.',
          ]},
        ],
      },
      {
        id: 'work-orders',
        title: 'Maintenance Work Orders',
        blocks: [
          { type: 'steps', items: [
            'Click "Work Orders" under Maintenance.',
            'The list shows all work orders with WO number, asset, priority, status, and assigned technician.',
            'To create a new work order, click "New Work Order."',
            'Select the asset (machine/equipment) from the dropdown.',
            'Enter the problem description, priority (Emergency, High, Medium, Low), and requested completion date.',
            'Assign a technician or maintenance team.',
            'When work begins, the technician updates status to "In Progress" and logs labor hours.',
            'Record parts used from the spare parts inventory (auto-deducted from stock).',
            'When complete, the technician enters completion notes and changes status to "Complete."',
            'The supervisor reviews and closes the work order.',
          ]},
          { type: 'tip', value: 'Anyone can submit a work order request. Operators should submit a request immediately when they notice equipment problems, strange noises, or safety concerns.' },
        ],
      },
      {
        id: 'pm-schedules',
        title: 'PM Schedules',
        blocks: [
          { type: 'text', value: 'PM (Preventive Maintenance) schedules define recurring maintenance tasks based on time intervals or usage counts.' },
          { type: 'steps', items: [
            'Click "PM Schedules" under Maintenance.',
            'The PM list shows all scheduled preventive maintenance tasks with asset, frequency, next due date, and status.',
            'Click "Add PM Schedule" to create a new recurring task.',
            'Select the asset, define the task (lubrication, filter change, belt inspection, etc.), and set the frequency (daily, weekly, monthly, or by usage hours/cycles).',
            'Assign a default technician or team.',
            'When a PM comes due, the system auto-generates a work order.',
            'After completion, the next due date is automatically calculated based on the frequency.',
          ]},
          { type: 'warning', value: 'Skipping preventive maintenance increases the risk of unplanned breakdowns. If a PM must be deferred, document the reason and the new scheduled date.' },
        ],
      },
      {
        id: 'asset-registry',
        title: 'Asset Registry',
        blocks: [
          { type: 'steps', items: [
            'Click "Asset Registry" under Maintenance.',
            'The registry lists all equipment and assets with ID, name, type, location, status (Running, Down, Maintenance, Decommissioned), and install date.',
            'Click an asset to see its profile: specifications, maintenance history, PM schedules, parts list, and documents (manuals, drawings).',
            'To add a new asset, click "Add Asset" and enter the details: name, type, manufacturer, model, serial number, install date, location, and criticality rating.',
            'Attach manuals, warranty documents, and photos to the asset record.',
          ]},
        ],
      },
      {
        id: 'parts-inventory',
        title: 'Spare Parts Inventory',
        blocks: [
          { type: 'steps', items: [
            'Click "Parts Inventory" under Maintenance.',
            'The parts list shows all spare parts with part number, description, quantity on hand, reorder point, and associated assets.',
            'When a part is used on a work order, it\'s auto-deducted from inventory.',
            'When stock falls below the reorder point, the system generates a purchase request notification.',
            'Click "Add Part" to add a new spare part to the inventory.',
            'Link parts to specific assets so the system knows which parts go with which machines.',
          ]},
        ],
      },
    ],
  },

  // ─── 31. PACKAGING & CUSTODY ──────────────────────────────────────────
  {
    moduleId: 'packaging-custody',
    title: 'Packaging & Custody',
    shortDescription: 'Full packaging workflow — queue, QC release, labeling, staging, chain of custody tracking, and document management.',
    icon: 'Inventory2',
    roles: ['PACKAGING', 'WAREHOUSE', 'QA', 'SHIPPING', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/packaging/queue', '/packaging/qc-release', '/packaging/labels', '/packaging/staging', '/packaging/custody', '/packaging/docs'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Packaging & Custody manages the complete packaging process from finished production through dock staging. It includes a packaging queue (jobs ready to pack), QC release station (final quality sign-off), label management (printing and applying labels/tags), staging & docks (organizing packages for pickup), chain of custody (tracking who handled what and when), and a documentation center (MTRs, certs, packing lists).' },
        ],
      },
      {
        id: 'packaging-queue',
        title: 'Packaging Queue',
        blocks: [
          { type: 'steps', items: [
            'Click "Packaging Queue" under Packaging & Custody in the sidebar.',
            'The queue shows all completed jobs ready for packaging, sorted by priority and due date.',
            'Click a job to see what needs to be packaged: pieces, dimensions, weight, and any special packaging instructions from the customer.',
            'Select the packaging method: banding, palletizing, boxing, or crating.',
            'Enter package details: piece count per package, package weight, package dimensions.',
            'Scan or enter each piece being added to the package for traceability.',
            'Click "Complete Package" when done. The package gets a unique package ID.',
          ]},
        ],
      },
      {
        id: 'qc-release',
        title: 'QC Release Station',
        blocks: [
          { type: 'steps', items: [
            'Click "QC Release Station" under Packaging & Custody.',
            'Packages pending QC release are listed here.',
            'Select a package and perform the final quality check: correct pieces, dimensions verified, no damage, labels correct.',
            'If everything checks out, click "Release." The package is cleared for shipping.',
            'If there\'s an issue, click "Hold" and enter the reason. The package is flagged and routed back for correction.',
          ]},
        ],
      },
      {
        id: 'label-management',
        title: 'Label Management',
        blocks: [
          { type: 'steps', items: [
            'Click "Label Management" under Packaging & Custody.',
            'Select a package or batch of packages to generate labels for.',
            'Choose label type: shipping label, product label, drop tag, customer-specific label.',
            'Preview the label. Verify barcode, heat number, grade, dimensions, and customer info.',
            'Click "Print" to send to the label printer.',
            'Scan the printed label onto the package to confirm application.',
          ]},
        ],
      },
      {
        id: 'staging-docks',
        title: 'Staging & Docks',
        blocks: [
          { type: 'steps', items: [
            'Click "Staging & Docks" under Packaging & Custody.',
            'The staging board shows dock assignments: which dock each shipment is staged at and its pickup time.',
            'Drag packages to dock positions to assign staging locations.',
            'The board uses color coding: Green = ready for pickup, Yellow = partially staged, Red = missing packages.',
            'When the carrier arrives, check off packages as they\'re loaded onto the truck.',
          ]},
        ],
      },
      {
        id: 'chain-of-custody',
        title: 'Chain of Custody',
        blocks: [
          { type: 'text', value: 'Chain of Custody tracks every handoff of material — from production completion through packaging, staging, loading, and delivery.' },
          { type: 'steps', items: [
            'Click "Chain of Custody" under Packaging & Custody.',
            'Search by package ID, order number, or heat number.',
            'The custody timeline shows every touchpoint: who handled the material, when, and where.',
            'Each handoff is recorded with a timestamp, operator ID, and location.',
            'Use this for compliance audits, customer inquiries, or loss investigations.',
          ]},
        ],
      },
      {
        id: 'documentation-center',
        title: 'Documentation Center',
        blocks: [
          { type: 'steps', items: [
            'Click "Documentation Center" under Packaging & Custody.',
            'The document center stores all shipping documents: MTRs, certificates of conformance, packing lists, BOLs, and customer-specific documentation.',
            'Search by order number, shipment number, or customer name.',
            'Click "Generate Document" to create a new document from templates.',
            'Attach documents to specific shipments or orders.',
            'Customers can access their documents through the customer portal or via emailed links.',
          ]},
        ],
      },
    ],
  },

  // ─── 32. DROP TAG ENGINE ──────────────────────────────────────────────
  {
    moduleId: 'drop-tag-engine',
    title: 'Drop Tag Engine',
    shortDescription: 'Dedicated tag lifecycle — queue, print center, apply station, listings, staging, loading, and traceability.',
    icon: 'Label',
    roles: ['PACKAGING', 'WAREHOUSE', 'SHIPPING', 'SHOP_SUPERVISOR', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/drop-tags/queue', '/drop-tags/print-center', '/drop-tags/apply', '/drop-tags/listings', '/drop-tags/staging', '/drop-tags/load', '/drop-tags/traceability'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Drop Tag Engine is a dedicated module for managing the lifecycle of drop tags (identification tags attached to individual pieces, bundles, or packages). It covers the full cycle: generating tags in the queue, printing at the print center, applying at the apply station, listing all active tags, staging tagged material, loading onto trucks, and tracing tags through the supply chain.' },
        ],
      },
      {
        id: 'tag-queue',
        title: 'Packaging Queue (Tag Generation)',
        blocks: [
          { type: 'steps', items: [
            'Click "Packaging Queue" under Drop Tag Engine in the sidebar.',
            'The queue shows all items needing drop tags: completed jobs, cut pieces, and packages awaiting tagging.',
            'Each item shows the order number, customer, product, quantity of tags needed, and priority.',
            'Click "Generate Tags" on an item to create the tag records with unique tag IDs.',
            'Tags are auto-populated with: tag ID, heat number, grade, dimensions, weight, customer, and order number.',
            'Review the tag data. Click "Send to Print" to move tags to the Print Center queue.',
          ]},
        ],
      },
      {
        id: 'print-center',
        title: 'Print Center',
        blocks: [
          { type: 'steps', items: [
            'Click "Print Center" under Drop Tag Engine.',
            'The print queue shows all tags ready to print with tag ID, tag type, and printer assignment.',
            'Select tags to print (individually or in batches).',
            'Choose the printer and tag format (metal tag, paper tag, barcode label, RFID tag).',
            'Click "Print." The system sends the job to the selected printer.',
            'Verify printed tags for readability and correct information.',
            'Mark tags as "Printed" to move them to the Apply Station queue.',
          ]},
        ],
      },
      {
        id: 'apply-station',
        title: 'Apply Station',
        blocks: [
          { type: 'steps', items: [
            'Click "Apply Station" under Drop Tag Engine.',
            'The apply queue shows printed tags ready to be attached to physical pieces.',
            'Scan the piece/package barcode, then scan the drop tag.',
            'The system confirms the match (correct tag for this piece) with a green checkmark.',
            'If it\'s a mismatch, the system shows a red alert. Do NOT apply the tag — find the correct one.',
            'After applying, the tag status changes to "Applied" and the piece is traceable by tag ID.',
          ]},
          { type: 'warning', value: 'Applying the wrong tag to a piece causes a traceability break. Always scan both the piece and the tag to verify the match before attaching.' },
        ],
      },
      {
        id: 'listings',
        title: 'Tag Listings',
        blocks: [
          { type: 'steps', items: [
            'Click "Listings" under Drop Tag Engine.',
            'The tag listing is a searchable table of all tags: generated, printed, applied, staged, shipped.',
            'Use filters for status, date range, customer, order, or heat number.',
            'Click any tag to see its full lifecycle: when generated, printed, applied, and to which piece/package.',
            'Export listings as CSV or PDF for inventory audits or customer documentation.',
          ]},
        ],
      },
      {
        id: 'staging-board',
        title: 'Staging Board',
        blocks: [
          { type: 'steps', items: [
            'Click "Staging Board" under Drop Tag Engine.',
            'The staging board shows tagged material organized by shipment and dock location.',
            'Scan tags as material is moved to the staging area. The board updates in real time.',
            'Verify all tags for a shipment are accounted for before the truck is loaded.',
            'The board shows: Green = all tags staged, Yellow = partially staged, Red = tags missing.',
          ]},
        ],
      },
      {
        id: 'loading',
        title: 'Loading Screen',
        blocks: [
          { type: 'steps', items: [
            'Click "Loading Screen" under Drop Tag Engine.',
            'Select the shipment being loaded.',
            'As each piece is loaded onto the truck, scan its drop tag.',
            'The system checks off each piece and updates the load manifest in real time.',
            'If a piece is scanned that doesn\'t belong to this shipment, the system alerts you immediately.',
            'When all pieces are loaded, click "Complete Loading." The shipment status changes to "Loaded."',
          ]},
        ],
      },
      {
        id: 'traceability',
        title: 'Tag Traceability',
        blocks: [
          { type: 'steps', items: [
            'Click "Traceability" under Drop Tag Engine.',
            'Enter a tag ID, heat number, or order number to trace.',
            'The traceability view shows the complete tag journey: generation → printing → application → staging → loading → shipping → delivery.',
            'Each step includes timestamp, operator, and location.',
            'Use "Forward Trace" from a heat number to find all tags and customers who received material from that heat.',
            'Use "Reverse Trace" from a customer complaint to trace back to the exact heat and mill source.',
          ]},
        ],
      },
    ],
  },

  // ─── 33. FREIGHT & DELIVERY ───────────────────────────────────────────
  {
    moduleId: 'freight-delivery',
    // The rate comparison is a design sample: no carrier is connected (qa/tools/phase12-manual.mjs keeps this true).
    sampleRoutes: ['/freight/comparison'],
    title: 'Freight & Delivery',
    shortDescription: 'See orders ready to ship, follow open shipments, find the ones that need attention, and read proof of delivery.',
    icon: 'LocalShipping',
    roles: ['SHIPPING', 'LOGISTICS', 'DISPATCH', 'CSR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/freight/planner', '/freight/comparison', '/freight/tracking', '/freight/exceptions'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Freight & Delivery reads the real shipments and orders on file. The Shipment Planner lists orders with finished work and nothing on the dock yet. The Tracking Board shows every open shipment under its status. The Exception Inbox lists the shipments that need someone. Proof of delivery shows what was recorded when a shipment was delivered. Shipments are still created, dispatched and delivered on the Shipping screen; these screens are where you see what to do next.' },
          { type: 'text', value: 'You see the shipments and orders of your own branches. People whose role covers every branch see all of them.' },
          { type: 'warning', value: 'Freight Comparison is a design sample with example figures. No carrier is connected, so there are no live rates, truck positions or carrier tracking events in the system.' },
        ],
      },
      {
        id: 'shipment-planner',
        title: 'Shipment Planner',
        blocks: [
          { type: 'steps', items: [
            'Click "Shipment Planner" under Freight & Delivery.',
            'The list shows each sales order that can ship, has at least one job ready to ship, and has no shipment waiting on the dock or loading.',
            'Each row gives the customer, the delivery town, the selling branch, the promised date (or how many days late it is) and how much of the work is ready and how much is still in the shop.',
            'Use the "Selling branch" filter to see one branch.',
            'Click "Plan shipment". The New shipment form opens on the Shipping screen with that order already looked up.',
            'Once the shipment is created, the order leaves this list.',
          ]},
        ],
      },
      {
        id: 'tracking-board',
        title: 'Tracking Board',
        blocks: [
          { type: 'steps', items: [
            'Click "Tracking Board" under Freight & Delivery.',
            'Four columns: On the dock, Loading, On the road, and Delivered in the last 7 days. The number at the top of a column is everything in it.',
            'A long column draws its first 50 cards, late ones first. "Show more" draws the next 50.',
            'A card marked "Late" has not left and its scheduled day has passed.',
            'Type in Search to find a shipment by its number, order, customer, carrier or bill of lading.',
            'Click a card to open the shipment on the Shipping screen.',
            'A yellow notice says how many shipments need attention and opens the Exception Inbox.',
          ]},
        ],
      },
      {
        id: 'exception-inbox',
        title: 'Exception Inbox',
        blocks: [
          { type: 'text', value: 'The inbox lists four kinds of shipment, worst first: recorded as lost; marked as an exception; late leaving (still on the dock or loading after its scheduled day); and delivered with no proof of delivery and no reason on file.' },
          { type: 'steps', items: [
            'Click "Exception Inbox" under Freight & Delivery.',
            'Read the reason on each row.',
            'Click "Open" to go to the shipment and deal with it on the Shipping screen.',
            'For a delivery with no proof, click "Proof of delivery" to see what is on file.',
            'A shipment leaves the inbox when its cause is gone: it ships, its proof or a reason is recorded, or its status changes.',
          ]},
          { type: 'tip', value: 'If the inbox says the shipments could not be loaded, it is not saying that nothing needs attention. Click "Refresh".' },
        ],
      },
      {
        id: 'proof-of-delivery',
        title: 'Proof of Delivery',
        blocks: [
          { type: 'text', value: 'Proof of delivery shows, for one shipment, when it was delivered, who signed for it, the stored image if there is one, or the reason given when no proof was taken, with the shipment\'s status history.' },
          { type: 'steps', items: [
            'Open it from the Exception Inbox with the "Proof of delivery" button.',
            '"Proof on file" shows the name and, if an image was stored, an "Open the image" button.',
            '"No proof taken" shows the reason that was typed when the delivery was recorded.',
            'A warning means the shipment was delivered with no name, no image and no reason. Record one on the Shipping screen.',
          ]},
        ],
      },
      {
        id: 'freight-comparison',
        title: 'Freight Comparison (sample)',
        blocks: [
          { type: 'text', value: 'This screen is a design sample. It shows example carriers and rates so the layout can be reviewed. Nothing on it is read from or saved to your records, and no carrier is asked for a rate.' },
        ],
      },
    ],
  },

  // ─── 34. SAFETY & EHS ────────────────────────────────────────────────
  {
    moduleId: 'safety-ehs',
    // Every screen of this chapter is a design sample with example data (qa/tools/phase12-manual.mjs keeps this true).
    sample: true,
    title: 'Safety & EHS',
    shortDescription: 'Safety management system covering incidents, inspections, permits, and training compliance.',
    icon: 'HealthAndSafety',
    roles: ['EHS', 'SAFETY_OFFICER', 'SHOP_SUPERVISOR', 'PLANT_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/safety', '/safety/stop-work', '/safety/assistant', '/safety/incidents', '/safety/inspections', '/safety/permits', '/safety/training', '/safety/observations', '/safety/capa'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Safety & EHS (Environment, Health & Safety) is a comprehensive safety management system. It covers: Safety Dashboard (overall safety metrics and trends), Stop-Work Authority (empowering anyone to halt unsafe operations), Safety Assistant (AI-powered safety guidance), Incident Management (reporting and investigating incidents), Safety Inspections (scheduled workplace safety audits), Permits (hot work, confined space, LOTO permits), Safety Training (safety-specific training tracking), Behavioral Observations (safety observation cards), and CAPA (Corrective and Preventive Actions).' },
        ],
      },
      {
        id: 'safety-dashboard',
        title: 'Safety Dashboard',
        blocks: [
          { type: 'steps', items: [
            'Click "Safety Dashboard" under Safety & EHS in the sidebar.',
            'The dashboard displays key safety metrics: days since last recordable incident, total incident count (YTD), near-miss count, open investigations, inspection compliance rate, and training compliance.',
            'The trend chart shows incident rates over the past 12 months.',
            'Click any metric to drill down into the underlying data.',
            'The "Safety Alerts" panel shows active safety bulletins, recent stop-work events, and overdue inspections.',
          ]},
        ],
      },
      {
        id: 'stop-work',
        title: 'Stop-Work Authority',
        blocks: [
          { type: 'text', value: 'Anyone — from the newest operator to the plant manager — has the authority and responsibility to stop work if they see an unsafe condition. This module makes it easy to exercise that right.' },
          { type: 'steps', items: [
            'Click "Stop-Work Authority" under Safety & EHS.',
            'Click "Issue Stop-Work" to halt an unsafe operation.',
            'Select the area or machine involved.',
            'Describe the hazard: what is unsafe and why work must stop.',
            'The system immediately notifies the supervisor, EHS team, and affected operators.',
            'Work cannot resume until the hazard is resolved and a "Resume Work" authorization is entered by a supervisor or EHS officer.',
            'The stop-work event is logged with full details for follow-up investigation.',
          ]},
          { type: 'warning', value: 'There are NO negative consequences for issuing a stop-work. It is always better to stop and investigate than to risk an injury. The company fully supports stop-work authority at all levels.' },
        ],
      },
      {
        id: 'safety-assistant',
        title: 'Safety Assistant (AI)',
        blocks: [
          { type: 'text', value: 'The Safety Assistant is an AI-powered chatbot that answers safety-related questions, looks up procedures, and provides guidance for hazard assessment.' },
          { type: 'steps', items: [
            'Click "Safety Assistant" under Safety & EHS.',
            'Type your safety question in natural language (e.g., "What PPE do I need for plasma cutting?" or "What\'s the lockout procedure for the shear?").',
            'The assistant retrieves the relevant safety procedure, regulation, or SDS (Safety Data Sheet).',
            'For complex situations, the assistant suggests consulting the EHS team directly.',
          ]},
        ],
      },
      {
        id: 'incidents',
        title: 'Incident Reporting & Investigation',
        blocks: [
          { type: 'steps', items: [
            'Click "Incidents" under Safety & EHS.',
            'The incident log shows all reported incidents with date, type, severity, status, and investigator.',
            'To report a new incident, click "Report Incident."',
            'Select the incident type: Injury, Near Miss, Property Damage, Environmental Release, or Vehicle Accident.',
            'Enter details: date/time, location, people involved, description of what happened, and immediate actions taken.',
            'Attach photos, witness statements, or documents.',
            'Assign an investigator and target investigation completion date.',
            'The investigator completes a root cause analysis (5-Why, Fishbone, or Fault Tree).',
            'Record corrective actions and track them to completion.',
            'Close the incident when all actions are verified complete.',
          ]},
        ],
      },
      {
        id: 'inspections',
        title: 'Safety Inspections',
        blocks: [
          { type: 'steps', items: [
            'Click "Inspections" under Safety & EHS.',
            'The inspection schedule shows all upcoming and overdue safety audits.',
            'Click a scheduled inspection to start it. The checklist loads with items to verify.',
            'Walk through the area and check each item: fire extinguishers, machine guards, PPE compliance, housekeeping, etc.',
            'Mark each item as Pass, Fail, or N/A. Add photos and notes for any deficiencies.',
            'Submit the inspection. Failed items auto-generate corrective action tasks.',
            'Track corrective action completion from the Inspections dashboard.',
          ]},
        ],
      },
      {
        id: 'permits',
        title: 'Safety Permits',
        blocks: [
          { type: 'text', value: 'Certain high-risk activities require permits before work can begin: hot work (welding, cutting, grinding in non-designated areas), confined space entry, lockout/tagout (LOTO), and working at heights.' },
          { type: 'steps', items: [
            'Click "Permits" under Safety & EHS.',
            'Click "Request Permit" and select the permit type.',
            'Fill in the details: location, scope of work, duration, personnel involved, and hazard controls.',
            'The system routes the permit to the authorizing person (supervisor, EHS, or both) for approval.',
            'Once approved, the permit is active for the specified duration.',
            'The permit holder must verify all controls are in place before starting work.',
            'When work is complete, close the permit. For hot work, a fire watch period is required before closing.',
          ]},
          { type: 'warning', value: 'Working without a required permit is a serious safety violation. If you\'re unsure whether a permit is needed, ask EHS before starting the work.' },
        ],
      },
      {
        id: 'safety-training',
        title: 'Safety Training',
        blocks: [
          { type: 'steps', items: [
            'Click "Training" under Safety & EHS.',
            'This is the safety-specific training tracker (separate from the general Training Engine).',
            'View safety training requirements by role: which safety courses are required and their recertification intervals.',
            'See compliance status: who is current, who is expiring, and who is overdue.',
            'Schedule safety training sessions: toolbox talks, annual safety refreshers, equipment-specific safety training.',
            'Record attendance and completion for each session.',
          ]},
        ],
      },
      {
        id: 'observations',
        title: 'Behavioral Safety Observations',
        blocks: [
          { type: 'steps', items: [
            'Click "Observations" under Safety & EHS.',
            'Behavioral observations are informal safety checks where anyone notes safe or at-risk behaviors.',
            'Click "New Observation" to log an observation.',
            'Select: Safe Behavior (positive reinforcement) or At-Risk Behavior (coaching opportunity).',
            'Describe what you observed. No names required for at-risk observations — the goal is to improve processes, not blame individuals.',
            'Observations feed into the safety dashboard\'s trends to identify areas needing attention.',
          ]},
          { type: 'tip', value: 'Aim for a ratio of at least 5 safe observations for every 1 at-risk observation. Positive reinforcement is the strongest driver of safety culture.' },
        ],
      },
      {
        id: 'capa',
        title: 'CAPA (Corrective and Preventive Actions)',
        blocks: [
          { type: 'text', value: 'CAPA is the process for ensuring that safety issues are not just fixed, but that the root cause is addressed and controls are put in place to prevent recurrence.' },
          { type: 'steps', items: [
            'Click "CAPA" under Safety & EHS.',
            'The CAPA log shows all open and recently closed corrective/preventive actions.',
            'CAPAs are generated from incidents, inspections, observations, or manual entry.',
            'Each CAPA includes: source event, root cause, corrective action (fix the immediate problem), preventive action (prevent recurrence), responsible person, and due date.',
            'Track CAPA implementation through the status workflow: Open → In Progress → Verification → Closed.',
            'Verify effectiveness: after implementation, monitor for recurrence over 30-90 days.',
            'Close the CAPA when effectiveness is confirmed. If the issue recurs, re-open and strengthen the corrective action.',
          ]},
        ],
      },
    ],
  },

  // ─── 35. ENTERPRISE ACCOUNT PORTAL ────────────────────────────────────
  {
    moduleId: 'enterprise-account',
    title: 'Enterprise Account Portal',
    shortDescription: 'Customer-facing account dashboard — order history, invoices, documents, preferences, and self-service tools.',
    icon: 'AccountBalance',
    roles: ['CUSTOMER', 'ACCOUNT_MANAGER', 'CSR', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/account/dashboard'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Enterprise Account Portal is a customer-facing dashboard where your customers can log in and manage their account. They can view order history, track active orders, download invoices and MTRs, update their preferences, and place repeat orders. For your internal team, it reduces inbound calls by giving customers self-service access to common information.' },
        ],
      },
      {
        id: 'customer-features',
        title: 'Customer-Facing Features',
        blocks: [
          { type: 'bullets', items: [
            'Order History — search and filter past orders, view line-item detail, and re-order with one click',
            'Active Orders — real-time status tracking for open orders (In Production, Packaging, Shipped, Delivered)',
            'Documents — download MTRs, certificates of conformance, BOLs, and invoices',
            'Invoices & Payments — view invoice history and current balance, make online payments (if enabled)',
            'Preferences — update contact info, ship-to addresses, product favorites, and communication preferences',
            'Support — submit questions or issues directly to the assigned CSR',
          ]},
        ],
      },
      {
        id: 'setup',
        title: 'Setting Up Customer Access',
        blocks: [
          { type: 'steps', items: [
            'Go to Customer Directory and open the customer\'s profile.',
            'Click the "Portal Access" tab.',
            'Click "Invite User" and enter the customer contact\'s name and email.',
            'The contact receives an email invitation to create their portal login.',
            'Set permissions: which features the contact can access (orders, documents, invoices, payments).',
            'Multiple contacts per company can have portal access with different permission levels.',
          ]},
          { type: 'tip', value: 'Encourage your top customers to use the portal for document downloads and order tracking. It saves your CSR team significant time on routine inquiries.' },
        ],
      },
    ],
  },

  // ─── 36. E-COMMERCE ADMIN ─────────────────────────────────────────────
  {
    moduleId: 'ecommerce-admin',
    title: 'E-Commerce Administration',
    shortDescription: 'Manage the online store catalog, product listings, steel outlet, and online settings.',
    icon: 'AdminPanelSettings',
    roles: ['ECOMMERCE_ADMIN', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/admin/catalog', '/admin/online-settings', '/shop/remnants'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'E-Commerce Administration covers the backend management of your online store. Catalog Admin lets you control which products appear online, set descriptions, images, and pricing visibility. Online Settings configures store behavior (checkout rules, shipping options, payment methods, customer registration). The Steel Outlet is a special section for selling off-cuts and remnant pieces at discounted prices.' },
        ],
      },
      {
        id: 'catalog-admin',
        title: 'Catalog Admin',
        blocks: [
          { type: 'steps', items: [
            'Click "Catalog Admin" under E-Commerce in the sidebar.',
            'The catalog manager shows all products with their online status: Published, Draft, or Hidden.',
            'Click a product to edit its online listing: title, description, images, specifications, and pricing visibility.',
            'Use "Publish" to make a product visible in the online store. Use "Hide" to remove it without deleting.',
            'Organize products into categories and subcategories for easy customer navigation.',
            'Set inventory visibility rules: show exact stock count, "In Stock / Out of Stock" only, or "Call for Availability."',
            'Preview the product page by clicking "Preview" before publishing.',
          ]},
        ],
      },
      {
        id: 'online-settings',
        title: 'Online Settings',
        blocks: [
          { type: 'steps', items: [
            'Click "Online Settings" under E-Commerce.',
            'Configure store settings: business hours display, minimum order amounts, shipping methods available, payment methods accepted.',
            'Set checkout rules: require account to order, allow guest checkout, require PO number.',
            'Configure email templates for order confirmation, shipping notification, and delivery confirmation.',
            'Set up tax rules by state/region.',
            'Enable or disable customer self-registration.',
            'Configure the store banner, announcements, and promotional content.',
          ]},
        ],
      },
      {
        id: 'steel-outlet',
        title: 'Steel Outlet',
        blocks: [
          { type: 'text', value: 'The Steel Outlet is a special section of the online store for selling off-cuts, short pieces, and remnants at discounted prices. This helps recover value from material that would otherwise be scrap.' },
          { type: 'steps', items: [
            'Remnant pieces are automatically flagged during production when a cut creates an off-cut below a configurable threshold.',
            'Review flagged remnants and set a discount percentage (or fixed price) for each.',
            'Publish to the Steel Outlet. Customers can browse and purchase remnants online at discounted prices.',
            'Remnants are first-come-first-served. When purchased, they\'re removed from the outlet and enter the normal order pipeline.',
          ]},
          { type: 'tip', value: 'Popular remnant materials (4×8 drops of A36 plate, short bars) sell quickly. Price them competitively to move inventory fast and free up warehouse space.' },
        ],
      },
    ],
  },

  // ─── 37. PLANNING ─────────────────────────────────────────────────────
  {
    moduleId: 'planning',
    title: 'Planning',
    shortDescription: 'Production planning and capacity management — schedule jobs, allocate machine time, and balance workloads.',
    icon: 'EventNote',
    roles: ['PLANNER', 'SHOP_SUPERVISOR', 'OPS_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/planning'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Planning is where production schedulers organize jobs across machines and shifts to meet delivery dates. It shows available capacity, pending jobs, and lets you drag-and-drop jobs onto machine timeslots. The planner automatically calculates load vs. capacity and warns about overloaded periods.' },
        ],
      },
      {
        id: 'using-planning',
        title: 'How to Schedule Jobs',
        blocks: [
          { type: 'steps', items: [
            'Click "Planning" in the sidebar under Service Center.',
            'The planning board shows a Gantt-style view with machines as rows and time as columns.',
            'Unscheduled jobs appear in the "Unscheduled" panel on the left.',
            'Drag a job from the Unscheduled panel onto a machine timeslot.',
            'The system checks the job\'s processing requirements against the machine capabilities.',
            'If the machine can handle the job, it snaps into place. If not, a warning appears.',
            'Adjust job duration by dragging the right edge of the job bar.',
            'Check the capacity bar at the bottom — it shows overall load vs. available hours.',
            'Click "Publish Schedule" to make the schedule visible to shop floor operators.',
          ]},
          { type: 'tip', value: 'Use "Auto-Schedule" to let the system automatically place all unscheduled jobs based on priority, due date, and machine availability. Review and adjust as needed.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'Job won\'t drop onto a machine', solution: 'The machine may not have the required capability for that processing operation. Check the job\'s operation type and the machine\'s configured capabilities in Admin > Processing Recipes.' },
            { problem: 'Capacity shows overloaded', solution: 'Too many jobs are scheduled for the available hours. Options: move jobs to another shift, extend the schedule to overtime, or re-negotiate delivery dates with customers.' },
            { problem: 'Schedule doesn\'t show on shop floor', solution: 'Make sure you clicked "Publish Schedule." Unpublished schedules are in draft mode and not visible to operators.' },
          ]},
        ],
      },
    ],
  },
  // ─── CUSTOMER GUIDE (shown to customer logins) ─────────────────────────
  {
    moduleId: 'customer-shop-guide',
    audience: 'customer',
    title: 'Shopping Online — Customer Guide',
    shortDescription: 'How to find products, get prices, place orders or request quotes, and track your orders and documents.',
    icon: 'Storefront',
    roles: [],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/shop'],
    sections: [
      {
        id: 'find-products',
        title: 'Finding Products',
        blocks: [
          { type: 'steps', items: [
            'Open the Shop from the menu.',
            'Pick a division (Metals, Plastics, Supplies) or type a grade, size or product name in the search box.',
            'On the search results, use the filters to narrow by product family, form or grade, or to show only items in stock.',
            'Click a product to see its details, stock and pricing.',
          ]},
          { type: 'tip', value: 'The Steel Outlet sells remnants (drops and offcuts) at a discount. Stock there is limited, so order soon when you find a fit.' },
        ],
      },
      {
        id: 'price-and-cut',
        title: 'Getting a Price and Cut-to-Size',
        blocks: [
          { type: 'steps', items: [
            'On the product page, enter the size you need (thickness, width, length) and the quantity.',
            'Add any processing you need, such as cutting.',
            'The price updates as you change the size and quantity.',
            'Click Add to Cart.',
          ]},
          { type: 'text', value: 'Some items need a person to review the price, for example unusual sizes or processing. Those lines are marked for review, and your order is sent as a quote request instead of an order.' },
        ],
      },
      {
        id: 'checkout',
        title: 'Placing an Order or Requesting a Quote',
        blocks: [
          { type: 'steps', items: [
            'Open the cart and check the quantities and line totals.',
            'Click Checkout (or Request Quote if any line needs review).',
            'Choose delivery, and enter your ship-to address, or choose pickup and the pickup location.',
            'Enter your PO number and a requested ship date if you have them, and any notes for our team.',
            'Pick a payment method, accept the terms, and submit.',
          ]},
          { type: 'text', value: 'You get an order number right away. Our team reviews every online order before it is confirmed, and quote requests come back with a price from your sales rep.' },
        ],
      },
      {
        id: 'track-orders',
        title: 'Tracking Your Orders',
        blocks: [
          { type: 'bullets', items: [
            'My Orders lists the orders you placed online and shows where each one is: in review, confirmed, in production, shipped or delivered.',
            'Account → Orders shows every order on your company account, including ones placed by phone or email.',
            'Account → Shipments shows what has shipped and the carrier.',
          ]},
        ],
      },
      {
        id: 'documents',
        title: 'Downloading Documents',
        blocks: [
          { type: 'steps', items: [
            'Open Account → Documents.',
            'Filter by type (invoice, packing list, bill of lading, certificate) or search by order number.',
            'Click a document to download it, or select several and download them together as a ZIP file.',
          ]},
        ],
      },
      {
        id: 'help',
        title: 'Getting Help',
        blocks: [
          { type: 'text', value: 'Your login only shows your own company\'s orders and documents. If something is missing, or you need a login for a colleague, contact your sales rep.' },
        ],
      },
    ],
  },
  // Chapters for the finance, purchasing, transfer, work order, invoice and administration screens (Phase 12).
  ...manualOperations,
]

export default manualModules

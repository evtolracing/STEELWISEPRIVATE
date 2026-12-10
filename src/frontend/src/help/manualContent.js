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
            'Location Manager — reviews and approves special pricing or rush orders',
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
            'Location Manager — price approvals and overrides',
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
            'Location Manager — reviews online orders and approves special requests',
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
            'Web store orders appear in "Online Inbox" under Orders, marked NEEDS REVIEW.',
            'Click the eye to see what the customer asked for: items, amounts and delivery.',
            'Accept (the green tick) makes the sales order and its work orders, so it goes under New Orders on the Order Board. An order over the customer\'s credit limit waits on credit hold instead.',
            'Hold (pause) or Reject (red cross) asks for a reason, which stays on the web order.',
            'If the order was a quote request, prepare the quote and send it back to the customer.',
          ]},
          { type: 'text', value: 'Many web orders at once: tick the ones to accept (the box in the header ticks every one shown) and press "Accept selected", or press "Accept all waiting" to accept every web order waiting for review. Orders on hold stay on hold. They are accepted a few at a time, so thousands take a few minutes; a bar shows how far it has got and you can keep working. A web order with no customer account cannot be ticked: accept it on its own and choose the customer. If someone accepts one of the same orders by hand at the same moment, it gets one sales order, not two.' },
        ],
      },
      {
        id: 'online-settings',
        title: 'How to Configure Online Settings',
        blocks: [
          { type: 'text', value: 'Online Settings holds two things: the checkout rules for the web store, and the order cut-off times of each location the store sells from. Saving needs the web shop administration right.' },
          { type: 'steps', items: [
            'Open "Online Settings" in the E-Commerce section of the sidebar.',
            'Checkout rules: set the auto-approve threshold, the amount above which a quote is required, the largest number of lines and quantity per line, guest checkout and whether account customers must give a PO number. Click the save button for the rules.',
            'Cut-off times: pick a location in "Select Location". The list holds the real locations marked "sells from" under Administration, Locations. A location whose times have never been saved says "not set yet".',
            'For each division, set the cut-off time in the location\'s own time zone, whether next-day shipping is offered, the days it ships, and whether same-day pickup is offered.',
            'Add a blackout window (start, end and reason) for days the location does not ship, such as a holiday or stock count.',
            'Save the location. The change is recorded in the audit log with your name.',
          ]},
          { type: 'warning', value: 'A location with no cut-off times saved promises nothing: the store, the cut-off clock and the promise check say the times are not set, and no next-day date is offered. The system never fills in a time by itself.' },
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
            'Location Manager — handles flagged orders and escalations',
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
            'Location Manager — reviews capacity utilization and bottlenecks',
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
    shortDescription: 'The machines of a location, the steps waiting at each, and the buttons that start, pause and complete a step.',
    icon: 'PrecisionManufacturing',
    roles: ['OPERATOR', 'SHOP_SUPERVISOR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS'],
    routes: ['/shopfloor'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Shop Floor shows the machines of one location and, for each machine, the steps waiting to be worked there. An operator opens their machine, picks the next job, and presses START, PAUSE and COMPLETE as the work goes. Each press is recorded with the operator and the time, so the time spent on a step is what was actually worked.' },
          { type: 'bullets', items: [
            'The figures on the screen are counted from the jobs and steps on file for the location shown',
            'A step is worked at the job\'s own location, by a person of that location',
            'Steps are worked in the order of the job\'s plan',
          ]},
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'Operators: start, pause and complete the steps at their machine',
            'Shop supervisors: watch the counts, run dispatch, change a plan when a machine is down',
            'Location managers: see what is running, queued and done today',
          ]},
        ],
      },
      {
        id: 'the-floor',
        title: 'Reading the Shop Floor Screen',
        blocks: [
          { type: 'steps', items: [
            'Open Shop Floor from the menu. It opens at your home location',
            'To look at another location or division, change Location or Division at the top',
            'The blue band counts the jobs of the location: In production, Not planned, Waiting for a machine, Queued, Running, and Steps done today',
            'Each machine has a card with its own Queued, Running and Done today',
            'Click a machine card to open its queue',
          ]},
          { type: 'tip', value: 'Not planned means the job has no route yet: plan it on the Order Board. Waiting for a machine means the job is planned and its next step is on no machine: press Run Dispatch to place the waiting steps on machines.' },
        ],
      },
      {
        id: 'start-a-job',
        title: 'How to Start a Step',
        blocks: [
          { type: 'steps', items: [
            'Open your machine from the Shop Floor screen',
            'Choose your name under Operator. The list holds the people of this location who are certified for this kind of machine',
            'Click the job in the Job Queue. The panel shows the order, the customer, the material, the due date, what to do at this step and the whole plan',
            'Check that the material at the machine is the material named on the job',
            'Press START. The step is now running under your name and the clock for it has started',
          ]},
          { type: 'warning', value: 'If START is refused, the screen says why. The usual reasons: an earlier step of the job is not finished, the machine is locked out, the person chosen is not certified for a machine that requires it, or the person belongs to another location.' },
        ],
      },
      {
        id: 'complete-operations',
        title: 'How to Pause and Complete a Step',
        blocks: [
          { type: 'steps', items: [
            'To stop for a while, press PAUSE and give a reason if you wish. The clock for the step stops',
            'To carry on, select the job again and press START',
            'When the step is done, press COMPLETE and confirm',
            'The step leaves this machine\'s queue. The job\'s next step appears in the queue of its machine',
            'When the last step of a job is completed, the job goes to quality inspection',
          ]},
          { type: 'tip', value: 'A supervisor can press Change plan on a job to move a step to another machine or change the steps that are not yet done. The change is kept in the job\'s history.' },
        ],
      },
      {
        id: 'common-mistakes',
        title: 'Common Mistakes to Avoid',
        blocks: [
          { type: 'do-dont', dos: [
            'Choose your own name under Operator before you press START',
            'Read the whole step before cutting any material',
            'Press PAUSE when you leave the machine, so the time on the step is true',
            'Press COMPLETE as soon as the step is done: the next machine is waiting for it',
          ], donts: [
            'Do not start a step under a colleague\'s name',
            'Do not work a job whose material does not match the job',
            'Do not leave a finished step running: the job cannot move on until it is completed',
          ]},
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          { type: 'troubleshoot', items: [
            { problem: 'A job is not in my machine\'s queue', solution: 'Its step may be placed on another machine, or not placed yet. On the Shop Floor screen look at Waiting for a machine: if it is not zero, a supervisor presses Run Dispatch.' },
            { problem: 'My name is not in the Operator list', solution: 'The list holds people whose home location is this location. Ask an administrator to check your home location and your certifications under Staff.' },
            { problem: 'START is refused', solution: 'Read the message. An earlier step must be completed first, the machine may be locked out, or the certification for this kind of machine may be missing or expired.' },
            { problem: 'The wrong material is at the machine', solution: 'Do not use it. Tell your supervisor, who can put the item on hold from its stock item screen.' },
            { problem: 'The counts look wrong', solution: 'They are counted for the location shown at the top. Check Location and Division.' },
          ]},
        ],
      },
      {
        id: 'done-criteria',
        title: 'How You Know It Worked',
        blocks: [
          { type: 'bullets', items: [
            'The completed step is gone from the machine\'s queue',
            'Steps done today on the machine card went up by one',
            'The job\'s next step is queued at its machine, or the job is waiting for inspection',
            'Time Tracking shows the time worked on the step under your name',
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
          { type: 'text', value: 'A shipment is one truckload for one order: which lines, how much of each, from which location, and on which carrier. Dispatching it takes the reserved stock out of inventory, updates the order, marks its jobs shipped and raises the invoice. Marking it delivered records who signed for it. Every step is recorded with the name of the person who did it.' },
          { type: 'text', value: 'The Freight and Delivery screens (planner, comparison, route, tracking, exceptions) read the real shipments.' },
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
            'Choose the location it ships from. Carrier and bill of lading number are optional and can be added later.',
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
          { type: 'text', value: 'Stock received against a purchase order takes its cost from the order line. Stock that was on hand before, or was received without an order, has no cost on file until someone enters one. Margin and stock value cannot be worked out for those items, so they are worth clearing.' },
          { type: 'text', value: 'A job\'s cost is its material plus the time clocked on its steps. Time is costed at the hourly rate on file for each kind of work center. Where a kind has no rate on file, a standard shop rate is used (for example $65 an hour for a saw and $140 for a laser) and the job and the order closeout say that labor is an estimate. To use your own figure, open the Shop Floor, press Manage Types, open the kind and enter its labor rate. Only cost roles see and set rates.' },
          { type: 'steps', items: [
            'Open Inventory and set the cost filter to On hand with no cost on file. The number in brackets is how many items are waiting',
            'Open an item and press Set cost',
            'Enter the unit cost. The screen shows what the stock on hand is worth at that cost',
            'Press Save cost. The change is kept in the item history with your name',
          ]},
          { type: 'tip', value: 'The cost filter and the Set cost button are shown only to the roles that may see cost.' },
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
            'Divisions and locations of a customer share the limit of the main account',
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
          { type: 'text', value: 'A tier with a start or end date only counts between those dates. Outside them the customer pays list price. A division or location of a customer uses the tier of its parent account.' },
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
          { type: 'tip', value: 'Set the tier on the main account. Its divisions and locations follow it automatically.' },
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
            { problem: 'Sales tax looks wrong on an order', solution: 'Tax is charged at the rate for the state of the location that sells the order, wherever it ships. A tax-exempt customer pays none. If a state shows no tax, its rate has not been entered yet: an administrator adds it under Admin > Sales Tax Rates.' },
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
            'Location Manager — reviews overrides daily, spots patterns, coaches staff',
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
            { problem: 'Override was rejected but customer expects the price', solution: 'Contact the customer and explain. Offer an alternative (different product, smaller discount, or escalate to location manager).' },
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
          { type: 'text', value: 'Admin Settings is where you configure the system itself. You manage user accounts and their roles, set up locations (sites and the storage areas inside them), configure cutoff times for next-day delivery, enable or disable modules per location, and set up integrations with external systems.' },
        ],
      },
      {
        id: 'who-uses-it',
        title: 'Who Uses It',
        blocks: [
          { type: 'bullets', items: [
            'System Admin — full access to all settings',
            'Location Manager — manages users and settings for their location',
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
        title: 'Staff With No Location',
        blocks: [
          { type: 'text', value: 'Most staff are held to their locations: they see the orders, stock, jobs and shipments of the locations on their login and nothing else. A staff login with no location at all can sign in but sees none of those records, which looks to that person like an empty or broken system.' },
          { type: 'steps', items: [
            'Open "User Management". If any active staff login has no location, a yellow notice at the top says how many.',
            'Click "Show them" to list only those logins. Each one is marked "No location".',
            'Open the three-dot menu on a row, choose "Edit User", pick a home location (and any other locations the person works at) and save.',
            'The login leaves the list and the count drops. When nobody is left, the notice says every active staff login has a location.',
          ]},
          { type: 'tip', value: 'Customer and partner logins, and roles that see every location (for example admin, executive and finance roles), are never counted: they do not need a location. A location manager does not see this notice, because people with no location are outside every location.' },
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
          { type: 'text', value: 'A location is either a location (a service center that sells, makes or ships) or a storage area inside a location (a yard, floor area, rack or bin). Every location list in the system, from the location picker to the web store, is read from this screen. A super admin or the tenant owner can add, switch off and delete locations. An admin can change the details of an existing one.' },
          { type: 'steps', items: [
            'Open "Locations" under Administration.',
            'To add one, click "Add location". Give it a short code (for example CT) and a name, choose its type, and say whether it is a location or a storage area inside another location.',
            'Fill in the address, phone, email, hours, time zone and manager. Tick the divisions it serves and the processes it can do.',
            'Tick "sells from" if orders can be sold at it, and "ships from" if shipments can leave from it. The web store and the cut-off settings list only locations that sell.',
            'Click save. The location appears in the location lists straight away.',
            'To change one, click it in the list, edit the fields and save. A location that is in use cannot be turned into a storage area.',
            'To stop using one, click "Switch off". The screen shows what is still attached to it. People assigned to it must be moved to another active location, which the same box lets you choose.',
            '"Switch on" brings a switched-off location back.',
          ]},
          { type: 'warning', value: 'Switch off, do not delete. A location that has ever been used (orders, stock, jobs, shipments or people) cannot be deleted: switching it off removes it from every list and keeps its history. Delete is only for a location added by mistake that nothing has used.' },
        ],
      },
      {
        id: 'set-cutoff-times',
        title: 'How to Set Cutoff Times',
        blocks: [
          { type: 'text', value: 'A cutoff time is the deadline for an order to qualify for next-day shipping. If the cutoff is 2:00 PM, an order placed before 2:00 PM at that location can ship the next shipping day; a later order ships the day after.' },
          { type: 'steps', items: [
            'Open "Online Settings" in the E-Commerce section of the sidebar and go to the cut-off times.',
            'Pick the location in "Select Location".',
            'Set the cutoff time, next-day shipping, shipping days and same-day pickup for each division.',
            'Add blackout windows for days the location does not ship.',
            'Save. The cutoff clock in the top bar and the promise check use the new times at once.',
          ]},
          { type: 'warning', value: 'Until a location\'s times are saved, the clock and the promise check say they are not set and promise no date.' },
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
          { type: 'text', value: 'Work Center Load lists, for each machine, how many planned steps are waiting and how many are being worked. It shows counts, not percentages, because steps do not carry time estimates yet. A machine is marked Long queue only when a machine of the same kind at the same location has at least three fewer steps waiting; the Rebalance recommendation then offers to move up to two jobs\' waiting steps across.' },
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
          { type: 'text', value: 'The simulation asks "what if" of the plant as it stands today. It reads the open jobs, the active work centers and their hours, the stock on file and the last 90 days of orders, works out what the coming 30, 60 or 90 days look like with nothing changed, and then works it out again with your changes.' },
          { type: 'steps', items: [
            'Click "Simulation" in the sidebar under Executive.',
            'Pick the location (or all locations) and how far ahead to look. "Things as they stand" shows the baseline.',
            'Add changes: demand up or down by a percentage for one category or all; a shift added or removed for a kind of work center; a machine down for a number of days; prices up or down; lead time longer or shorter.',
            'Click "Run". Throughput, on-time percentage, backlog in days, revenue and margin are shown beside the baseline with the difference.',
            'Read the assumptions under the result. They say exactly how each figure is worked out.',
            'Give the scenario a name and click "Save". Saved scenarios are listed for everyone in leadership and open again with their changes.',
            'Tick two or more saved scenarios and click "Compare" to see them side by side.',
          ]},
          { type: 'tip', value: 'A change that names a category or a kind of work center with nothing on file does nothing, and the result says so.' },
        ],
      },
      {
        id: 'forecast-explorer',
        title: 'Forecast Explorer',
        blocks: [
          { type: 'text', value: 'The forecast is a statistical forecast of weekly orders, made from your order history. The method depends on how much history a series has: a 4-week moving average for 6 to 15 weeks, Holt exponential smoothing with a damped trend for 16 to 103 weeks, and Holt-Winters with a 52-week season from 104 weeks. The screen shows the method, its settings and its accuracy on the last 4 weeks (WAPE: the misses as a share of what was ordered).' },
          { type: 'steps', items: [
            'Click "Forecasts" under Executive in the sidebar.',
            'Choose to forecast the total, by product category or by location, in dollars or pounds, 4, 13 or 26 weeks ahead.',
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
          { type: 'text', value: 'A live view of one location, read from the floor\'s own records: each work center with the job running on it, how many jobs are waiting, how much of today it has been on the clock, and whether it is down.' },
          { type: 'steps', items: [
            'Click "Digital Twin" under Executive and pick the location.',
            'Each card is a work center. Running means a job is in process on it; Waiting means jobs are queued and none is running; Idle means nothing is queued; Down means its machine is out of service, has open downtime or an open maintenance work order.',
            'The percentage is the time clocked on that work center today against its hours for the day.',
            'Use the state buttons to show only the running, waiting, idle or down work centers.',
            'Below the cards: stock on hand at the location by category, the shipments leaving today, and the purchase orders and transfers arriving.',
            'The screen reads the plant again every 30 seconds. Turn "Live" off to hold it still, and click "Refresh" to read it now.',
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
          { type: 'text', value: 'Time on a plan: once a step has its kind of work, the Plan Job box shows how long the step should take and where that comes from: the set-up and run minutes of its processing recipe for the pieces typed, or the shop\'s typical minutes when no recipe covers that kind of machine. The job\'s total is beside the number of steps. If you know better, type your own minutes for the step; they are saved with the plan and nothing overwrites them. These are the minutes the Master Schedule plans the job with. A step left on its standard follows its recipe: when the recipe or a time factor is changed, the steps still waiting are timed again. The job\'s window on the Production Workflow board shows each step\'s time and the work still to do.' },
          { type: 'text', value: 'Checking the estimates against the floor: Admin, Processing Recipes, Measured times lists each kind of machine with the recipe that times it, how many steps finished, and how the time recorded compares with what was estimated. Once five steps planned from a recipe are finished it says on target, slower or faster, suggests the run time measured, and opens the recipe with that figure filled in for you to check and save. A kind of machine with no recipe is marked, with a button to add one. A recipe\'s Work Center is one of your own kinds of machine (Shop Floor, Manage Types).' },
          { type: 'text', value: 'What to do at a step shows wherever the job does: on the card on the Order Board and the Production Workflow board (the step the job is on now), on the job screen beside each step, on the order and the work order, in each machine\'s queue on the Shop Floor, and large at the top of the job an operator has selected.' },
          { type: 'text', value: 'Step lights: the job screen, the cards on the Order Board, the cards on the Production Workflow board, each machine\'s queue on the Shop Floor, the Queue View of the Schedule, the work orders on an order\'s page and a work order\'s page show one light for each step of the plan, in order, with the step\'s name written on it. Green with a tick is finished, the glowing blue light is the step running now, an orange outline is a step queued at its machine, and grey is not started. Nothing needs pointing at; pointing adds the machine. On the Shop Floor the light with the dark ring is the step for the machine you are looking at.' },
          { type: 'text', value: 'The Production Workflow board (Planning, Workflow Board) is worked with the mouse. Click a card to open the job: a job that is not planned opens the Plan Job box, any other opens a window with every step, what to do at it, and buttons for everything below. Drag a card up or down its column to put the jobs in the order you want; the order is kept for everyone, and jobs you have not placed follow the ones you have. Drag a card to another column to move the job: onto Queued to pick a machine for its next step, back to Waiting for a machine to take it off, onto Waiting QC, Packaging, Ready to ship or On hold to move it there, and from one of those back into production. The column says what a drop will do before you let go. A step is started and finished at its machine on the Shop Floor, where the operator, pieces and time are recorded, so a card cannot be dragged into Running or Steps done. Work center leads, production managers, schedulers, location managers and administrators can arrange the board. The search box finds a job by its number, order, customer, step or machine; clear it to arrange. On the Planning page, each count opens the board at that column and each machine opens its queue.' },
          { type: 'text', value: 'Change plan is also on the boards: the fork button on a card on the Order Board and the Production Workflow board, a click on a job on the Schedule, and the Change plan button under a job on a machine\'s queue on the Shop Floor.' },
          { type: 'steps', items: [
            'To change the plan, click Change plan',
            'Pick another machine for a step, rename it, move it up or down, remove it, or click Add a step',
            'Type why the plan is changing and click Save the plan. The change is added to the history with your name',
          ]},
          { type: 'text', value: 'Finished steps are locked. A step that is running or has time recorded can move to another machine of the same kind: the time already recorded stays with the first machine and the clock carries on at the new one. Such a step cannot be removed or become another kind of work. A step put on a machine shows in that machine\'s queue straight away. Work center leads, schedulers, production managers, location managers and administrators can change a plan; everyone else can view it.' },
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
    title: 'Logistics',
    shortDescription: 'Where outbound loads are built, dispatched, delivered and followed: Shipping, the Shipment Planner and Shipment Tracking.',
    icon: 'LocalShipping',
    roles: ['SHIPPING', 'LOGISTICS', 'DISPATCH', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/shipping', '/freight/planner', '/freight/tracking'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Logistics is the outbound side of the business. Loads are built and dispatched on the Shipping screen, planned on the Shipment Planner and followed on Shipment Tracking. Every figure on these screens comes from the shipments on file.' },
          { type: 'tip', value: 'The older addresses Logistics > Tracking, Dispatch Planning and Route Optimization now open Shipment Tracking and the Shipment Planner, so old bookmarks still work.' },
        ],
      },
      {
        id: 'shipments',
        title: 'Shipments',
        blocks: [
          { type: 'steps', items: [
            'Open Shipping from the sidebar.',
            'The list shows every shipment with its number, order, location, carrier and status.',
            'Create a shipment from an order, choose the lines and quantities on the load, and pick the carrier.',
            'Dispatch the shipment when the truck leaves. Dispatch takes the stock out of inventory and raises the invoice.',
            'Mark the shipment delivered when the customer signs for it.',
          ]},
        ],
      },
      {
        id: 'planning',
        title: 'Planning and Tracking',
        blocks: [
          { type: 'text', value: 'The Shipment Planner lists the loads waiting to go out so they can be grouped by day and location. Shipment Tracking shows the shipments on the road and their latest status.' },
        ],
      },
    ],
  },

  // ─── 20. COMMERCIAL ──────────────────────────────────────────────────
  {
    moduleId: 'commercial',
    title: 'Commercial',
    shortDescription: 'RFQs & Quotes and All Orders for the order pipeline, and Demand Shaping for tips that move orders off busy weeks.',
    icon: 'BusinessCenter',
    roles: ['CSR', 'SALES_REP', 'BRANCH_MANAGER', 'SALES_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/sales/rfq-inbox', '/orders', '/commercial/demand-shaping'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Commercial module is where sales and operations manage the order pipeline. RFQs & Quotes takes requests to quotes to orders, and All Orders lists every order from every channel (phone, online, POS, mobile rep). Demand Shaping offers tips while an order is entered, such as a later ship date for a discount when the location is busy, and reports how often orders took them.' },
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
          { type: 'text', value: 'Demand Shaping offers tips on the order entry screen and at online checkout, to move work off a busy week without turning an order away. A tip is only a suggestion: the order can always be placed as it is.' },
          { type: 'text', value: 'How busy a location is, is worked out from its plan each time it is asked, never typed in. Booked hours are the unfinished plan steps with a start and an end inside the next 7 days, at no more than 10 hours a day each. Capacity is the location\'s active machines times 10 hours times 5 working days. A location is busy at 80% of capacity. A location with no active machine has no load figure, and nothing is suggested from it. Plan steps with no times on file are not counted as booked hours; they are shown as unscheduled.' },
          { type: 'steps', items: [
            'On the order entry screen, tips appear under Demand Shaping Suggestions when the location is busy, the order is rush, or the customer has an open order shipping within a week.',
            'Later ship date and off-peak slot: a percentage off the order (2 to 7% for a later date, 3 to 5% for an off-peak slot). An off-peak slot is offered only when the plan shows that week is quiet at the location.',
            'Other location: a location with a shorter queue. Moving from rush to standard: suggested with no price change.',
            'Open order: opens the customer\'s open order so the two can go out on one delivery. Nothing is merged and there is no discount.',
            'Click the tip\'s button to take it. It shows as Taken, and the Pricing Summary shows the discount. Click the x on a taken tip to let it go.',
            'When the order is saved, the discount comes off each line\'s price, so the order total, the tax and every invoice carry it. The invoice line says "less 4% scheduling discount". Tips together take no more than 10% off.',
            'If the ship date is moved earlier than the date taken, or the priority is raised again, the tip and its discount are dropped.',
            'Online checkout shows only the other-location tip, the one checkout can act on.',
            'Commercial > Demand Shaping shows, for a chosen period, the tips shown, the tips taken on a saved order, the discounts those orders were given, and the share that moved work off a busy week. Tips clicked but never saved on an order are counted apart.',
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
          { type: 'text', value: 'Sales Rep Mobile is a phone-sized set of screens for outside sales reps. A rep can find a customer, look up live stock at any location, enter an order at the customer\'s own price and send it to the office, and see the orders they have entered.' },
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
            'Tap "Inventory" to look up live stock by product, grade or size at any location.',
            'Tap "My Orders" to see the orders you entered and their status. An order that has not started production can be cancelled there.',
          ]},
          { type: 'warning', value: 'Sales Rep Mobile needs a connection. If an order cannot be sent, the screen says so and nothing is saved, so submit it again when you have signal.' },
          { type: 'tip', value: 'The delivery date preview is a guide only. Confirm the date with the location before promising it to the customer.' },
        ],
      },
    ],
  },

  // ─── 24. QUALITY & COMPLIANCE ─────────────────────────────────────────
  {
    moduleId: 'quality-compliance',
    title: 'Quality & Compliance',
    shortDescription: 'QC inspections of received and produced material, and the provenance of any stock item or heat.',
    icon: 'VerifiedUser',
    roles: ['QA', 'QC_INSPECTOR', 'QA_MANAGER', 'COMPLIANCE', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/qc', '/provenance'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'QC Inspections is where material is inspected and held or released. Provenance Lookup answers where a stock item or a heat came from and where it went: the mill, the tests on file, every receipt, transfer, processing step and shipment.' },
          { type: 'tip', value: 'The older address QA/QC now opens QC Inspections.' },
        ],
      },
      {
        id: 'qaqc',
        title: 'QC Inspections',
        blocks: [
          { type: 'steps', items: [
            'Open QC Inspections from the sidebar.',
            'The queue lists the material waiting for inspection.',
            'Open an item, record what was checked and the result.',
            'Release material that passes. Put material that fails on hold with the reason.',
          ]},
          { type: 'warning', value: 'Never release material that fails a critical check without documented approval.' },
        ],
      },
      {
        id: 'provenance',
        title: 'Provenance Lookup',
        blocks: [
          { type: 'steps', items: [
            'Open Provenance (address /provenance).',
            'Type a stock item number (from the stock tag) or a heat number (from the mill test report) and press Search.',
            'The left side shows the item: grade, size, weight, where it is now and who owns it, then the mill test report and test results on file for its heat.',
            'The journey summary names the mill, where the material was received and the customer it shipped to.',
            'The trace history lists every event in date order: the heat cast, tests, receipts, transfers, processing and shipments.',
            'Press "Open heat" to see the heat with all its stock, or "Print report" to print the trace.',
          ]},
          { type: 'tip', value: 'The search is kept in the address, so a lookup can be bookmarked or sent to a colleague.' },
        ],
      },
    ],
  },

  // ─── 25. SUPPLIER QUALITY MANAGEMENT ──────────────────────────────────
  {
    moduleId: 'supplier-quality',
    title: 'Supplier Quality Management',
    shortDescription: 'Supplier approval, incoming inspection of received material, supplier nonconformances, SCARs and monthly scorecards.',
    icon: 'Assessment',
    roles: ['QA', 'QC_INSPECTOR', 'QA_MANAGER', 'PURCHASING', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/sqm/receiving', '/sqm/inspections', '/sqm/snc', '/sqm/scar', '/sqm/scorecards', '/sqm/suppliers'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Supplier Quality keeps the quality record of the mills and distributors you buy from. It has six screens: Suppliers (who is approved, their contacts and certificates), Inbound Receiving (receipts and where each stands with incoming inspection), IQC Inspections (the inspection itself), Nonconformances (material that is not what was ordered), SCAR Management (formal corrective action requests to a supplier) and Scorecards (a monthly score worked out from the records).' },
          { type: 'text', value: 'Every screen reads and saves your own records. A failed lot puts the stock item on a quality hold through the same hold the Inventory screens use, so held material cannot be sold or cut until the hold is released.' },
        ],
      },
      {
        id: 'suppliers',
        title: 'Suppliers',
        blocks: [
          { type: 'steps', items: [
            'Open Supplier Quality, then Suppliers. The tiles at the top count suppliers by approval status and show certificates that expire in 60 days or have expired. Click a tile to filter the list to that status.',
            'Search by name, code or city. A search with no match says so.',
            'Click "Add supplier" and fill in the name, type, address and what they supply. A new supplier starts as Pending evaluation.',
            'Open a supplier to see four tabs: Overview, Contacts, Certificates and Quality record.',
            'To change the approval, use Approve, Approve with conditions or Disqualify. Conditions are required to approve with conditions, and a reason is required to disqualify. Every change is kept in the history with who made it.',
            'On Contacts, add each person and mark one as the main contact for quality matters.',
            'On Certificates, enter the certificate, its number, who issued it and when it expires. A certificate that is about to expire or has expired is flagged on the list.',
          ]},
        ],
      },
      {
        id: 'inbound-receiving',
        title: 'Inbound Receiving',
        blocks: [
          { type: 'text', value: 'This screen lists material received from suppliers on the Receiving screen and shows where each receipt stands with incoming inspection. It does not receive material: do that on Receiving first.' },
          { type: 'steps', items: [
            'Open Inbound Receiving. The tiles count receipts that are awaiting inspection, started, being inspected, passed, accepted with a deviation and failed. Click a tile to filter.',
            'Narrow the list with the search box (tag, heat or purchase order) or the "Received in the last" period.',
            'Click "Inspect" on a receipt that is awaiting inspection.',
            'Choose how much of the lot is checked and enter the pieces in the lot. The screen works out how many pieces to check.',
            'Click "Start inspection". The inspection opens on IQC Inspections.',
          ]},
        ],
      },
      {
        id: 'iqc-inspections',
        title: 'IQC Inspections',
        blocks: [
          { type: 'steps', items: [
            'Open IQC Inspections, or arrive here from Inbound Receiving. The tabs separate inspections by status.',
            'Open an inspection. It shows the receipt, the supplier, the heat and the pieces to check.',
            'Enter the measurements for each piece and click "Save". The server judges each reading against its limits, and a reading outside its limits is flagged.',
            'Record whether the mill certificate was compared with the material and whether heat number, grade and size agree.',
            'Click "Finish inspection". An inspection with nothing entered cannot be finished.',
            'If every reading is inside its limits the lot is passed and the material stays available.',
            'If a reading is outside its limits you are offered two choices. "Fail the lot" raises a supplier nonconformance and puts the stock item on a quality hold. Accepting a deviation keeps the item available and needs a written reason.',
            'A finished inspection is read-only.',
          ]},
        ],
      },
      {
        id: 'snc',
        title: 'Supplier Nonconformances',
        blocks: [
          { type: 'steps', items: [
            'Open Nonconformances. The tabs separate open and closed records, and the search finds one by number, tag or description.',
            'A nonconformance raised by a failed inspection already names the inspection, the supplier and the stock item on hold.',
            'To raise one by hand, click "New nonconformance", enter the stock item tag and what is wrong, and choose whether to put the item on a quality hold. The supplier is taken from the heat.',
            'Record the cost when it is known.',
            'Choose a disposition and say why, and what was agreed with the supplier. Use as is releases the hold at once. Return to vendor keeps the item on hold so it cannot be sold. Scrap keeps it on hold as well. Rework keeps the hold until the nonconformance is closed.',
            'Close the nonconformance when the disposition is carried out. It cannot be closed before a disposition is recorded, and a closed one cannot be changed.',
            'For a serious or repeated problem, use "Raise a SCAR for this nonconformance".',
          ]},
        ],
      },
      {
        id: 'scar',
        title: 'SCAR Management',
        blocks: [
          { type: 'text', value: 'A SCAR (Supplier Corrective Action Request) is a formal request to a supplier to find the cause of a problem and stop it happening again. It is worked through the 8D steps, D1 to D8.' },
          { type: 'steps', items: [
            'Open SCAR Management. Click "New SCAR", or raise one from a nonconformance so the supplier and the problem are filled in.',
            'A new SCAR is a draft. Edit the title, the problem, the severity and the owner, then click "Issue to supplier". Issuing sets the date the response is due.',
            'When the supplier answers, click "Record response" and enter what they answered, who answered and when it was received. The screen shows whether the answer was on time or late.',
            'Sign off each 8D step as it is done, with a note of what was done. A step can be reopened. Steps cannot be signed off on a draft.',
            'After the corrective action is in place, record the effectiveness check: what was checked and whether the problem has come back.',
            'Close the SCAR when every step is signed off. If steps are still open the screen refuses and says which.',
            'A SCAR raised by mistake can be cancelled with a reason.',
          ]},
          { type: 'tip', value: 'The system does not send the SCAR to the supplier. Send it by email or post as you do today, then record the response here.' },
        ],
      },
      {
        id: 'scorecards',
        title: 'Supplier Scorecards',
        blocks: [
          { type: 'steps', items: [
            'Open Scorecards. Each supplier has a score and a grade for the month, worked out from inspections, receipts and SCARs.',
            'Click "Recalculate" to work the last three months out again from the records.',
            'Choose another month to see that month. The list is ordered best first.',
            'Click a grade tile to filter the list to that grade, or search for one supplier.',
            'Open a supplier to see its months side by side.',
          ]},
        ],
      },
    ],
  },

  // ─── 26. CUSTOMER QUALITY ─────────────────────────────────────────────
  {
    moduleId: 'customer-quality',
    title: 'Customer Quality',
    shortDescription: 'Customer claims, returns (RMA), corrective action requests and credit approvals.',
    icon: 'SupportAgent',
    roles: ['CSR', 'QA', 'QA_MANAGER', 'BRANCH_MANAGER', 'FINANCE', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET'],
    routes: ['/customer-quality/claims', '/customer-quality/rma', '/customer-quality/car', '/customer-quality/credits'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Customer Quality handles a customer complaint from the first report to the decision. It has four screens: Claims Inbox (what the customer reported and what was decided), RMA Management (material coming back), CAR Management (corrective action requests worked through the 8D steps) and Credits and Approvals (credits waiting for a manager).' },
          { type: 'text', value: 'Every screen reads and saves your own records. A return opened from a claim is a real return on the Returns screen, against the same order.' },
        ],
      },
      {
        id: 'claims-inbox',
        title: 'Claims Inbox',
        blocks: [
          { type: 'steps', items: [
            'Open Customer Quality, then Claims Inbox. The tiles count open claims, the tabs separate them by status, and the search finds a claim by its number, the customer or the order.',
            'Click "New claim". Enter the sales order number and click to find the order. The screen shows the customer and what shipped. An unknown order number says so.',
            'Choose the stock item that shipped, say what is wrong, set the priority, and enter what the customer reported, the quantity affected and the amount claimed. Click "Enter claim". The claim is entered as new, against the order and its customer.',
            'Click "Start investigation" when someone picks it up. Save investigation notes and the amount as they become known.',
            'Attach photos or documents with "Attach". They are kept in the document store with the claim.',
            'Decide the claim with "Accept" or "Reject". When accepting, enter the amount approved. More than was claimed cannot be approved.',
            'For an accepted claim, "Open a return (RMA)" opens a return for the material. More than shipped cannot be returned, a return cannot be opened before the claim is accepted, and a claim gets one return.',
            'If the cause needs fixing, click "Open a corrective action request".',
            'Click "Close claim" with a closing note when everything is settled.',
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
          { type: 'text', value: 'A CAR (Corrective Action Request) records the cause of a problem and what is done so it does not happen again. It is worked through the 8D steps, D1 to D8.' },
          { type: 'steps', items: [
            'Open CAR Management. Click "New CAR", or open one from a claim so it is linked to that claim. A CAR can also come from an audit, with no claim, and a claim can be linked afterwards with "Link a claim".',
            'Enter the title, the problem, the owner and the due date, then click "Open CAR".',
            'Record containment and the root cause, and say where the root cause is.',
            'Add each action with "Add action": what is to be done, who owns it and when it is due. Mark an action done when it is finished. Overdue actions are flagged.',
            'Sign off each 8D step as it is done. Signing off D1 moves the CAR to in progress.',
            'When the root cause is the mill, "Raise a SCAR with the mill" raises a supplier corrective action request that stays linked to the CAR. The SCAR on the Supplier Quality side names the CAR.',
            'Record the verification, then click "Close CAR". If steps are still open the screen refuses and says which.',
            'A CAR opened by mistake can be cancelled with a reason.',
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
            'Who approves depends on the amount: up to $1,000 anyone who may issue credits; up to $10,000 the credit manager, a location or operations manager or above; more than $10,000 the CFO or the executive. Nobody approves their own request.',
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
    title: 'Contractor Portal',
    shortDescription: 'Who is in the building: announced visits, the check-in kiosk, people on site, and approved contractors with their insurance and site orientation.',
    icon: 'Badge',
    roles: ['SECURITY', 'RECEPTION', 'EHS', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/contractors/active', '/contractors/registry', '/contractors/invitations', '/contractors/kiosk'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Contractor Portal records every visitor and contractor on site. It has four screens: Visitor Pre-Registration (announce a visit before it happens), the Check-In Kiosk (the screen at reception where people sign in and out), Visitors and Contractors on Site (who is in the building now) and the Contractor Registry (approved companies, their insurance, and their workers\' site orientation).' },
          { type: 'text', value: 'Every screen reads and saves your own records. A badge number given at the kiosk comes from the visitor badge counter, so no two visits share one.' },
        ],
      },
      {
        id: 'pre-registration',
        title: 'Visitor Pre-Registration',
        blocks: [
          { type: 'steps', items: [
            'Open Contractor Portal, then Pre-Registration. The list shows announced visits for today, today and later, or any day.',
            'Click "Announce a visit". Choose the location and the visitor type. For a contractor worker, pick the worker from the registry.',
            'Enter the visitor\'s name and company, who they are here to see, the purpose, when they arrive and leave, and any notes for reception. Save.',
            'To change a visit, click "Change", edit it and save. To withdraw it, click "Cancel visit".',
            'Reception sees announced visits on the kiosk and on the Expected today tab of the on-site screen.',
          ]},
        ],
      },
      {
        id: 'check-in-kiosk',
        title: 'Check-In Kiosk',
        blocks: [
          { type: 'steps', items: [
            'Open the kiosk on the reception tablet and choose the kiosk location.',
            'An arriving person taps "I am arriving" and types their name, company or visit number. An announced visit or a registered contractor is found and checked in with one tap.',
            'A person with no appointment taps "I do not have an appointment" and enters their name, company, phone, what they are and the purpose of the visit.',
            'The person names who they are here to see and accepts the site safety rules, then taps "Check in". The kiosk shows the badge number to write on the badge.',
            'A leaving person taps "I am leaving" and types their name or badge number. The kiosk signs them out and says goodbye.',
          ]},
          { type: 'warning', value: 'Contractors working on site must be in the contractor registry first. A registered contractor who is not cleared (for example the company is not approved, or the site orientation is missing) cannot be checked in: the kiosk says why and sends them to reception.' },
        ],
      },
      {
        id: 'active-visitors',
        title: 'Visitors and Contractors on Site',
        blocks: [
          { type: 'steps', items: [
            'Open Contractor Portal, then Active Visitors. The tiles show how many people are on site now, how many are contractors and visitors, who checked in today, who is still expected, and contractor insurance to chase.',
            'The On site tab lists everyone signed in, with badge, company, host and hours on site. Anyone on site for more than 8 hours is flagged. Click "Check out" to sign a person out from here.',
            'The Expected today tab lists announced visits that have not arrived. Click "Check in" to sign one in from here.',
            'The Visit log tab finds past visits by name, company, badge or host, within a date range.',
            'In an evacuation, the On site tab is the roll call.',
          ]},
        ],
      },
      {
        id: 'contractor-registry',
        title: 'Contractor Registry',
        blocks: [
          { type: 'steps', items: [
            'Open Contractor Portal, then Registry. The Companies tab lists contractor companies with their contact, insurance expiry, checks and approval.',
            'Click "New company". Enter the name, contact and the date the insurance expires. Tick "Certificate of insurance verified" and "Safety program reviewed" when each has been done.',
            'Approve, suspend or reject a company from its row. A company cannot be approved until its certificate of insurance is verified; the screen says why.',
            'Open the Workers tab and click "New worker". Choose the company and enter the worker\'s name.',
            'Record the worker\'s site orientation with the date it was completed and how long it is good for. Recording it also approves the worker\'s site access.',
            'The "May check in" column shows whether a worker can sign in at the kiosk today.',
          ]},
        ],
      },
    ],
  },

  // ─── 28. TRAINING ENGINE ──────────────────────────────────────────────
  {
    moduleId: 'training-engine',
    title: 'Training Engine',
    shortDescription: 'Training courses, who holds which certificate, what is due or expired, and operator qualifications by machine.',
    icon: 'School',
    roles: ['HR', 'TRAINING_MANAGER', 'SHOP_SUPERVISOR', 'BRANCH_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/training/dashboard', '/training/courses', '/training/my-certs', '/training/matrix'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'The Training Engine tracks who is trained for what. It has four screens: the Training Dashboard (who is compliant and what is running out), the Course Catalog (courses and how long each certificate lasts), My Certifications (your own training and certificates) and the Competency Matrix (operators against safety courses and machine qualifications).' },
          { type: 'text', value: 'Every screen reads and saves your own records. The same training records are used by the Safety module\'s Training screen.' },
        ],
      },
      {
        id: 'training-dashboard',
        title: 'Training Dashboard',
        blocks: [
          { type: 'steps', items: [
            'Open Training, then Dashboard. The tiles show people tracked, how many are fully compliant, certificates expiring in 30 days, expired certificates and overdue training.',
            'Click "Assign training", choose the course, the people and the due date, and save.',
            'When a person finishes a course, click "Record completion" on their row. Enter the date, the test score if the course has a test, the instructor and the certificate number. The certificate\'s expiry is worked out from the course.',
            'For a certificate that is running out or has expired, click "Record renewal" once the person has retrained.',
            'The lists below show certificates expiring soon, expired certificates, overdue training and recent completions.',
          ]},
        ],
      },
      {
        id: 'course-catalog',
        title: 'Course Catalog',
        blocks: [
          { type: 'steps', items: [
            'Open Training, then Courses. Search or filter by category, and show offered or retired courses.',
            'Click "New course". Enter the code, title, category, how it is delivered, its length, how many months the certificate is valid for (leave empty if it never expires) and the pass mark (leave empty if there is no test).',
            'Use "Assign" on a course to assign it to people.',
            'Open a course\'s roster to see who still has it to do, who is overdue, who completed it and who was waived. From the roster you can move a due date or waive the training for a person.',
            'Retire a course that is no longer given. Its past records are kept.',
          ]},
        ],
      },
      {
        id: 'my-certs',
        title: 'My Certifications',
        blocks: [
          { type: 'steps', items: [
            'Open Training, then My Certifications.',
            'The tiles count your certificates, how many are current, how many expire soon and the training you still have to do.',
            'The first list is the training assigned to you with its due date. The second is your certificates with the date completed, the expiry, the score and the certificate number.',
          ]},
        ],
      },
      {
        id: 'competency-matrix',
        title: 'Competency Matrix',
        blocks: [
          { type: 'steps', items: [
            'Open Training, then Competency Matrix. Choose the location and the category.',
            'The Safety courses view shows each operator against each course: current, expiring soon, late or missing.',
            'The Machine skills view shows each operator against each kind of machine, with the level they are qualified to.',
            'Click a cell in the Machine skills view to set an operator\'s level and the date the qualification expires, then save.',
            'Tick "Showing gaps only" to see only the people with something missing.',
          ]},
        ],
      },
    ],
  },

  // ─── 29. PRODUCTION QUALITY ───────────────────────────────────────────
  {
    moduleId: 'production-quality',
    title: 'Production Quality',
    shortDescription: 'In-process inspection, inspection plans, mill and lab tests, nonconformances (NCRs) with material review, control charts and traceability.',
    icon: 'FactCheck',
    roles: ['QA', 'QC_INSPECTOR', 'QA_MANAGER', 'SHOP_SUPERVISOR', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/production-quality/dashboard', '/production-quality/inspections', '/production-quality/ncr', '/production-quality/spc', '/production-quality/trace'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Production Quality records what was measured on the shop floor and what was done when something was wrong. It has five screens: the Quality Dashboard, Inspections (record an inspection, inspection plans, and mill and lab tests), NCR Management (nonconformances and the material review board), SPC Charts (control charts and capability) and Traceability (everything about a heat, a stock item, an order or a job).' },
          { type: 'text', value: 'Every screen reads and saves your own records. Final inspection of a finished job is still done on the QC Inspections screen.' },
        ],
      },
      {
        id: 'quality-dashboard',
        title: 'Quality Dashboard',
        blocks: [
          { type: 'steps', items: [
            'Open Production Quality, then Dashboard, and choose the period. The period is kept in the address, so a reload or a shared link shows the same view.',
            'The tiles show first pass yield, NCRs raised, cost of poor quality, NCRs waiting for the material review board (MRB), characteristics out of control, readings taken and failed inspections.',
            'The charts show first pass yield by week and by work center, and NCRs by defect (by count or by cost) and by work center.',
            'The lists show NCRs waiting for the MRB, characteristics out of control now, the least capable processes and the oldest open NCRs. Click an out-of-control row to open its chart.',
          ]},
        ],
      },
      {
        id: 'inspections',
        title: 'In-Process Inspections',
        blocks: [
          { type: 'text', value: 'The Inspections screen has four tabs: Record an inspection, Recorded inspections, Inspection plans, and Mill and lab tests.' },
          { type: 'steps', items: [
            'Inspection plans: click "New plan", name it, say what kind of work it is for and add its characteristics. Each characteristic has a unit, lower and upper limits, a target and how many readings are taken. A new plan is a draft. Click "Make active" to put it into use. Retire a plan that is no longer used. A plan that has inspections can be retired but not deleted.',
            'Record an inspection: choose the job, the work center or the plan to see what to measure. Enter the readings. A reading outside its limits is flagged before you save.',
            'Save. An inspection inside its limits is saved as passed. One with a reading outside its limits is saved as failed, and says what failed.',
            'From a failed inspection, click "Raise NCR" to open a nonconformance that is linked to the inspection.',
            'Recorded inspections: filter by result, plan, work center or date, or search for one by number. Open one to see its readings and any NCR. Filters are kept in the address.',
            'Mill and lab tests: click "Enter a test result", choose the heat (and the stock item if the test is for one piece), the kind of test, the date, the certificate number and the mill or lab. Add each result with its minimum and maximum. A result under its minimum is called out. Save the test with its verdict.',
          ]},
        ],
      },
      {
        id: 'ncr',
        title: 'NCR Management',
        blocks: [
          { type: 'text', value: 'Raise an NCR (nonconformance report) when material does not meet its requirement. The material is held until the material review board signs the disposition.' },
          { type: 'steps', items: [
            'Open Production Quality, then NCR. The tabs separate all open, open, waiting for MRB, dispositioned, closed and cancelled. Search or filter by defect and work center.',
            'Click "Raise NCR". Say where it was found, the defect, the severity, what is wrong and the details. Name the job, the work center and the stock item tag if there is one. Tick "Put the stock item on quality hold" to hold the material.',
            'Open the NCR and click "Propose a disposition". Choose the disposition and say why it is the right one. "Send to MRB" sends it to the material review board.',
            'The quality manager, the production manager or a manager above them signs it off, or sends it back for another disposition. Signing releases the held stock item where the disposition allows it.',
            'Record the root cause, what was done about it and the cost of poor quality.',
            'Click "Close NCR" with a closing note saying how it was checked.',
            'An NCR raised by mistake can be cancelled with a reason. Any hold it placed is released.',
            'The History at the bottom shows every step and who took it.',
          ]},
        ],
      },
      {
        id: 'spc',
        title: 'SPC Charts',
        blocks: [
          { type: 'text', value: 'SPC (Statistical Process Control) charts show whether a process is stable. There is one point per inspection. The control limits come from a baseline of earlier inspections, so a later shift or drift shows as a flagged point.' },
          { type: 'steps', items: [
            'Open Production Quality, then SPC. Choose the period and where the control limits come from.',
            'The list on the left shows each characteristic and machine with its state: in control, out of control, not capable, or too few readings. Tick "Out of control only" to shorten it.',
            'Click a characteristic. Two control charts are drawn: averages and ranges when an inspection has several readings, or single readings and moving ranges when it has one.',
            'Flagged points are listed under the charts with the rule each one broke.',
            'Capability (Cpk and Ppk) is worked out against the limits of the characteristic.',
            'Open "Readings behind the chart" to see the numbers as a table.',
          ]},
          { type: 'tip', value: 'The period, the baseline and the chosen chart are kept in the address, so you can send a colleague a link to exactly what you are looking at.' },
          { type: 'text', value: 'Alerts. When an inspection is saved, its readings go on their machine\'s chart at once. If they break a rule, the person who saved it is told, and an alert goes out: it is listed under "Alerts waiting" at the top of the SPC page, on the Integrations page and on the shop-floor exception feed, and it is sent to the alert channel when one is set up. A check of every machine\'s chart also runs with the daily scheduled run.' },
          { type: 'steps', items: [
            'Acknowledge: say what was found or done. The alert leaves the waiting list and the note stays with it.',
            'Raise NCR: the NCR form opens filled in from the alert. The NCR answers every open flag on that chart.',
            'Work order: raises a quality-related maintenance work order on the machine\'s asset. It waits for maintenance to approve it. The machine needs an asset under Maintenance, Assets.',
            'Tick "All" to see the alerts already dealt with, with their NCR or work order.',
          ]},
          { type: 'text', value: 'Locking limits. Once a process has run steady, open its chart and click "Lock these limits". The dialog shows the limits before anything is saved, and warns when the baseline itself broke a rule; you can then lock anyway only by saying why. From then on every inspection is judged against the locked limits, whatever period you look at, so a slow drift cannot widen them. Click "Recalculate limits" after a real change to the process (a new machine, tooling or method), or "Unlock" to go back to limits from the baseline.' },
          { type: 'warning', value: 'Charts and inspections marked "Data pack" are made-up readings from the production quality data pack, there to try the screens. They never send an alert. Remove them with remove-production-quality.sql before relying on the charts.' },
        ],
      },
      {
        id: 'traceability',
        title: 'Production Traceability',
        blocks: [
          { type: 'steps', items: [
            'Open Production Quality, then Traceability.',
            'Choose what to look for (everything, heats, stock items, orders, jobs, inspections, NCRs or shipments), type a number or name and click "Search". A search with no match says so.',
            'Pick a result. The trace opens with tabs for the timeline, material, orders, jobs, inspections, NCRs and shipments.',
            'A job trace shows the material it used, its inspections and its NCRs. A heat trace shows every stock item of the heat and where each went.',
            'The trace is kept in the address, so it survives a reload and can be shared as a link.',
          ]},
        ],
      },
    ],
  },

  // ─── 30. MAINTENANCE ──────────────────────────────────────────────────
  {
    moduleId: 'maintenance',
    title: 'Maintenance',
    shortDescription: 'Maintenance work orders, machines, preventive maintenance schedules, downtime and spare parts.',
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
            'Open Maintenance, then Dashboard, and choose the period.',
            'The tiles show open work orders, overdue PMs, PM compliance, downtime hours, MTBF and MTTR (average time between breakdowns and average time to repair), and parts to reorder.',
            'The lists show open work orders, overdue preventive maintenance, preventive maintenance due this week, downtime by machine and parts at or under their reorder point.',
            'Click "Make due PM work orders" to make a work order for every schedule that is due and does not already have an open one. "Make work order" on a row does it for one schedule.',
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
          { type: 'text', value: 'A PM (preventive maintenance) template says what the job is. A schedule says which machine gets it and how often.' },
          { type: 'steps', items: [
            'Open Maintenance, then PM Schedules. The Templates tab lists templates. Click "New template" and enter the code, name, hours of work and the checklist, one step per line. Tick "Lockout/tagout required" when the job needs it.',
            'On the Schedules tab click "New schedule". Choose the machine and the template, and say how often: every so many days, weeks or months, or every so many machine hours. Enter when it is next due.',
            'For a schedule by machine hours, use "Record hour meter" to enter the hours on the meter now.',
            'Click "Make due work orders" to make work orders for everything due, or "Make work order" on one schedule. A schedule that already has an open work order does not get a second one.',
            'Open a schedule\'s History to see its past work orders, when each was scheduled and completed, and the hours it took.',
            'Suspend a schedule to pause it. Cancel it to retire it.',
          ]},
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
            'Open Maintenance, then Parts. The tiles and filters show all parts, parts at or under their minimum, and parts out of stock.',
            'Click "New part". Enter the part number, name, category, maker, the minimum (reorder at), the maximum, the unit, the unit cost, the storeroom and bin, and how many are on hand now.',
            'Use "Receive" on a part when a delivery arrives: enter the quantity received and the purchase order or packing slip.',
            'Use the issue button to give parts to an open maintenance work order: choose the work order and the quantity.',
            'Use "Count" after counting the shelf: enter what was counted and the reason. On hand is set to the count.',
            'Open "Movements" to see every receipt, issue and count for the part.',
            'The Reorder list tab shows each part at or under its minimum, how many to order to reach its maximum, and the order value.',
          ]},
          { type: 'tip', value: 'The reorder list tells you what to buy. It does not raise a purchase order.' },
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
          { type: 'text', value: 'You see the shipments and orders of your own locations. People whose role covers every location see all of them.' },
          { type: 'text', value: 'Freight Comparison prices a shipment with the carriers and rate tables the business keeps on its "Carriers and rates" tab: per mile, per hundredweight by weight break, or a flat charge, with a minimum, a fuel surcharge and charges for liftgate, tarp, oversize and residential delivery. Pick a shipment, tick what it needs, and choose a carrier; the carrier, cost, transit days and miles are saved on the shipment. Miles come from the map service when a map key is set up, otherwise from an estimate between ZIP code areas, and the screen says which. "Route" shows the stops in order with the miles and expected arrival of each.' },
          { type: 'warning', value: 'No outside carrier system is connected: the prices are worked out from the rate tables kept here, and there are no truck positions or carrier tracking events.' },
        ],
      },
      {
        id: 'shipment-planner',
        title: 'Shipment Planner',
        blocks: [
          { type: 'steps', items: [
            'Click "Shipment Planner" under Freight & Delivery.',
            'The list shows each sales order that can ship, has at least one job ready to ship, and has no shipment waiting on the dock or loading.',
            'Each row gives the customer, the delivery town, the selling location, the promised date (or how many days late it is) and how much of the work is ready and how much is still in the shop.',
            'Use the "Selling location" filter to see one location.',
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
        title: 'Freight Comparison',
        blocks: [
          { type: 'text', value: 'Freight Comparison shows what each carrier on file would charge to deliver a shipment, and saves the carrier you choose on the shipment. The prices come from the rate tables you keep on the "Carriers and rates" tab. No carrier system is connected, so these are your agreed rates, not live quotes.' },
          { type: 'steps', items: [
            'Open Freight, then Freight Comparison. On the "Carriers and rates" tab, add each carrier and its rate lines (for example a rate per mile with a minimum charge and a fuel charge). A carrier with no name, or a rate with no charge, is refused with the reason. A carrier that is no longer used is made inactive.',
            'On the "Compare carriers" tab, pick a shipment on the left. The list can show shipments on the dock, shipments with a carrier chosen, or all shipments.',
            'The screen shows the weight, the stops and the distance. Distance is road miles from the map service when a map key is set up. Without one the miles are estimated, and the screen says so.',
            'Tick the extras the delivery needs: liftgate, tarp, oversize load or residential delivery. Carriers that do not offer an extra say so.',
            'Each carrier that can take the load is listed with its linehaul, fuel, stops and extras, total and transit time. A carrier that cannot take it is listed with the reason.',
            'Click "Choose" on a carrier. The carrier, its cost, the transit days and the distance are saved on the shipment. "Take back" removes the choice.',
            'Once a shipment has left the dock its carrier can no longer be changed.',
          ]},
          { type: 'tip', value: 'The server works the price out again from the rate tables when you choose, so the cost saved on the shipment is always the one your rates give.' },
        ],
      },
    ],
  },

  // ─── 34. SAFETY & EHS ────────────────────────────────────────────────
  {
    moduleId: 'safety-ehs',
    title: 'Safety & EHS',
    shortDescription: 'Safety records: incidents, inspections, permits to work, training, observations, corrective actions and stop-work.',
    icon: 'HealthAndSafety',
    roles: ['EHS', 'SAFETY_OFFICER', 'SHOP_SUPERVISOR', 'PLANT_MANAGER', 'ADMIN'],
    divisions: ['METALS', 'PLASTICS', 'SUPPLIES'],
    routes: ['/safety', '/safety/stop-work', '/safety/assistant', '/safety/incidents', '/safety/inspections', '/safety/permits', '/safety/training', '/safety/observations', '/safety/capa'],
    sections: [
      {
        id: 'what-it-does',
        title: 'What This Module Does',
        blocks: [
          { type: 'text', value: 'Safety and EHS (environment, health and safety) keeps the safety record of each location. It has nine screens: the Safety overview, Stop-Work, the Safety assistant, Incidents, Inspections, Permits to work, Safety training, Safety observations and Corrective actions.' },
          { type: 'text', value: 'Every screen reads and saves your own records. A person held to one location sees only that location\'s records. Every record keeps a history of each step and who took it.' },
        ],
      },
      {
        id: 'safety-dashboard',
        title: 'Safety Overview',
        blocks: [
          { type: 'steps', items: [
            'Open Safety. The tiles show days since the last recordable incident, TRIR and DART for the last 12 months, open incidents, open corrective actions, stop-work in force, overdue inspections, permits approved or in force, observations in the last 12 weeks and training overdue.',
            'TRIR and DART are rates per 200,000 hours worked, so they need the hours worked each month. Enter the month, the hours worked and the headcount on the overview and click "Save hours".',
            'The chart shows safe and at-risk observations per week.',
          ]},
        ],
      },
      {
        id: 'stop-work',
        title: 'Stop-Work Authority',
        blocks: [
          { type: 'text', value: 'Anyone, from the newest operator to the plant manager, may stop work they believe is unsafe.' },
          { type: 'steps', items: [
            'Open Safety, then Stop-Work. The tiles show how many are in force now, how many were raised and cleared in the last 30 days, and the average time to clear.',
            'Click "Stop work". Say what is stopped (a machine or work center, an area, equipment or a job), which one, why, how severe it is, what is unsafe and what caused it if known. The record names the person who raised it.',
            'Open the stop-work to see its clearance steps. Mark each step done as it is finished and add evidence notes.',
            'When every step is done, a supervisor clicks "Clear: work may resume". If more work is needed, "Send back" returns it with a reason.',
            'Cleared stop-work events stay on the list under the cleared filter.',
          ]},
          { type: 'warning', value: 'There are no negative consequences for raising a stop-work. It is always better to stop and look than to risk an injury.' },
        ],
      },
      {
        id: 'safety-assistant',
        title: 'Safety Assistant (AI)',
        blocks: [
          { type: 'steps', items: [
            'Open Safety, then Assistant.',
            'Pick one of the questions offered or type your own, for example what is overdue this week or which incidents are still open.',
            'The answer is written by the AI service from your safety records, and lists the record numbers it used so you can open them and check.',
          ]},
          { type: 'tip', value: 'The assistant only reads. It does not change a record, and it answers from your records, not from regulations or general safety advice.' },
        ],
      },
      {
        id: 'incidents',
        title: 'Incident Reporting and Investigation',
        blocks: [
          { type: 'steps', items: [
            'Open Safety, then Incidents. Search by number, title or person, or filter by status, kind and severity. Tick "OSHA recordable only" to see just those.',
            'Click "Report incident". Say what kind it is, how bad, when and where it happened, what happened, who was involved, what was done right away and any witnesses. Save it as a draft or report it. The incident opens with its number.',
            'Triage the incident with notes. It moves to triaged.',
            'Under Investigation, name the lead investigator and the due date, choose the method, and record the answers to "why", the root cause, contributing factors, findings and lessons learned. Click "Finish investigation" when it is complete.',
            'For an injury, fill in "Injury and OSHA": body parts, nature, treatment, days away and days restricted.',
            'Click "Raise corrective action" for each thing that must be fixed. The action appears on the Corrective actions screen.',
            'Click "Close incident". Closing waits until every corrective action raised from it is verified. A closed incident can be reopened with a reason.',
          ]},
        ],
      },
      {
        id: 'inspections',
        title: 'Safety Inspections',
        blocks: [
          { type: 'steps', items: [
            'Open Safety, then Inspections. The Checklists tab lists the checklists. Click "New checklist" and enter its name, kind, how often it is done, the pass mark and the items to check, one per line.',
            'On the Inspections tab click "Schedule inspection". Choose the checklist, the date, the inspector and the equipment or area.',
            'Open the inspection and click "Start". Mark each item Pass or Fail. "Mark the rest pass" passes everything not yet answered.',
            'For anything wrong, click "Add defect": say which item, how severe, what is wrong and where, and whether the equipment was taken out of service.',
            'Click "Complete inspection". The score is worked out, and the inspection is passed or failed against the checklist\'s pass mark.',
            'For each defect, click "Raise action" to open a corrective action, then "Resolve" when it is fixed.',
          ]},
        ],
      },
      {
        id: 'permits',
        title: 'Permits to Work',
        blocks: [
          { type: 'text', value: 'High-risk work needs a permit before it starts: lockout/tagout, hot work, electrical work, confined space entry, a critical crane lift, work at height and excavation.' },
          { type: 'steps', items: [
            'Open Safety, then Permits. Click "Request permit" and choose the kind of permit.',
            'Enter the job, where exactly, when it is valid from and to, the hazards, the controls, the PPE and the crew. Each kind asks for its own details, such as the energy sources and locks for a lockout, the fire watch for hot work, or the attendant and rescue plan for a confined space.',
            'Open the permit and click "Send for review". The people who must sign do so under Sign-offs, and the permit is approved with "Approve".',
            'Before work starts, tick the checks the permit needs. A lockout cannot start until the try-start is done and zero energy is confirmed. For a confined space, record the atmosphere test.',
            'Click "Start work". While work is under way the permit can be suspended with a reason and resumed.',
            'Click "Close permit" when the work is finished. A lockout cannot be closed until all locks are removed.',
          ]},
          { type: 'warning', value: 'Working without a required permit is a serious safety violation. If you are not sure a permit is needed, ask the safety manager before starting.' },
        ],
      },
      {
        id: 'safety-training',
        title: 'Safety Training',
        blocks: [
          { type: 'steps', items: [
            'Open Safety, then Training. The tiles show how many are current, overdue, expiring in 30 days and expired.',
            'On the Courses tab click "New course" and enter the code, title, category, delivery, length, how many months it is valid for and the pass mark.',
            'On the Assignments tab click "Assign training". Choose the course, the people and the due date.',
            'When a person finishes, click "Record completion": the date, the test score, the instructor and the certificate number. The expiry date is worked out from the course.',
            'An assignment that is no longer needed can be cancelled.',
          ]},
        ],
      },
      {
        id: 'observations',
        title: 'Safety Observations',
        blocks: [
          { type: 'steps', items: [
            'Open Safety, then Observations. The tiles count safe or recognized observations and at-risk or hazard observations for the filters chosen.',
            'Click "Record observation". Say what was seen, the category, when and where, and what you saw. Tick whether you talked with the person on the spot and what was said.',
            'Tick "Immediate danger (work was stopped)" if it was. Tick "Do not show my name" to keep your name off the record others see.',
            'For something that needs fixing, click "Raise action". An observation with an open action cannot be closed.',
          ]},
          { type: 'tip', value: 'Record the good as well as the bad. Recognizing safe work is the strongest driver of a safe shop.' },
        ],
      },
      {
        id: 'capa',
        title: 'Corrective Actions',
        blocks: [
          { type: 'text', value: 'A corrective action is something that must be done to remove a hazard, with an owner and a due date. Actions are raised from incidents, inspection defects and observations, or on their own.' },
          { type: 'steps', items: [
            'Open Safety, then Corrective actions. Filter by status, by where the action came from, by "Mine" or by overdue.',
            'Click "New action" to raise one directly: what must be done, the details, the owner, the priority and the due date.',
            'The owner clicks "Start work", then "Mark done" when it is finished.',
            'It is then checked with "Verify" and the result recorded. If the fix did not work, the action goes back to the owner.',
            'Click "Close action" once it is verified.',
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

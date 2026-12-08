/**
 * The people and companies of the core business data pack: staff at the five branches, customer accounts,
 * carriers. Plain data: scripts/build-core-data-pack.js creates each one through the application.
 * Every name is made up. Phone numbers use the 555 exchange and e-mail domains are not real mail boxes.
 */

export const BRANCHES = ['JX', 'BC', 'CT', 'L2', 'PV'];
export const STAFF_DOMAIN = 'steelwise-staff.com';

// Corporate staff: they reach every branch.
export const CORPORATE = [
  { key: 'coo', first: 'Dale', last: 'Hutchins', role: 'COO', title: 'Vice President, Operations', home: 'CT', phone: '(517) 555-0102' },
  { key: 'cfo', first: 'Marianne', last: 'Kowalczyk', role: 'CFO', title: 'Controller', home: 'L2', phone: '(517) 555-0104' },
  { key: 'credit', first: 'Renee', last: 'Vandenberg', role: 'CREDIT_MANAGER', title: 'Credit Manager', home: 'L2', phone: '(517) 555-0107' },
  { key: 'salesdir', first: 'Curtis', last: 'Brandt', role: 'SALES_DIRECTOR', title: 'Director of Sales', home: 'JX', phone: '(517) 555-0109' },
  { key: 'buyer', first: 'Priya', last: 'Raman', role: 'OPS_MANAGER', title: 'Purchasing Manager', home: 'CT', phone: '(517) 555-0112' },
  { key: 'quality', first: 'Alan', last: 'Sorensen', role: 'OPS_MANAGER', title: 'Quality Manager', home: 'CT', phone: '(517) 555-0115' },
];

// Branch staff, in the same order of jobs at every location.
const BRANCH_ROLES = [
  ['manager', 'BRANCH_MANAGER', 'Location Manager'],
  ['sales1', 'CSR', 'Inside Sales'],
  ['sales2', 'SALES_REP', 'Inside Sales'],
  ['planner', 'PRODUCTION_MANAGER', 'Production Supervisor'],
  ['shipping', 'SHIPPING_COORDINATOR', 'Shipping Coordinator'],
  ['receiving', 'RECEIVING_CLERK', 'Receiving and Inventory'],
];
const BRANCH_PEOPLE = {
  JX: [['Tom', 'Reinhardt'], ['Angela', 'Pruitt'], ['Derek', 'Mallory'], ['Luis', 'Ortega'], ['Brenda', 'Kessler'], ['Marcus', 'Tillman']],
  BC: [['Sharon', 'Whitlock'], ['Kyle', 'Brennan'], ['Natalie', 'Fuentes'], ['Greg', 'Oberlin'], ['Darnell', 'Hayes'], ['Tina', 'Schaefer']],
  CT: [['Ray', 'Lindqvist'], ['Megan', 'Dorsey'], ['Paul', 'Novak'], ['Hector', 'Salinas'], ['Joyce', 'Abernathy'], ['Wade', 'Collier']],
  L2: [['Karen', 'Stolz'], ['Jared', 'Pembroke'], ['Monica', 'Reyes'], ['Steve', 'Garrity'], ['Latoya', 'Benson'], ['Phil', 'Draper']],
  PV: [['Doug', 'Vanderlaan'], ['Heather', 'Maddox'], ['Brian', 'Tubbs'], ['Carla', 'Jimenez'], ['Russ', 'Holloway'], ['Emily', 'Stroud']],
};
const PHONE_BASE = { JX: '(517) 555-02', BC: '(269) 555-03', CT: '(517) 555-04', L2: '(517) 555-05', PV: '(517) 555-06' };
const email = (first, last) => `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, '') + `@${STAFF_DOMAIN}`;

export const STAFF = [
  ...CORPORATE.map((p) => ({ ...p, email: email(p.first, p.last), branch: p.home, corporate: true })),
  ...BRANCHES.flatMap((b) => BRANCH_ROLES.map(([key, role, title], i) => {
    const [first, last] = BRANCH_PEOPLE[b][i];
    return { key: `${b}.${key}`, first, last, role, title, branch: b, home: b, email: email(first, last), phone: `${PHONE_BASE[b]}${String(11 + i * 3).padStart(2, '0')}` };
  })),
];

// Shop floor operators: one for every kind of machine a branch has, and the packing station.
const OPERATOR_NAMES = {
  JX: [['Travis', 'Boone'], ['Miguel', 'Santos'], ['Earl', 'Wickham'], ['Jamal', 'Curry'], ['Scott', 'Pfeiffer'], ['Tony', 'Marek']],
  BC: [['Andre', 'Wallace'], ['Cody', 'Ferris'], ['Linh', 'Tran'], ['Bobby', 'Haskell'], ['Dennis', 'Roark'], ['Shane', 'Urban']],
  CT: [['Victor', 'Dellinger'], ['Nate', 'Kowalski'], ['Omar', 'Haddad'], ['Chad', 'Bergstrom'], ['Ricky', 'Paulson'], ['Jesse', 'Tanner'], ['Glen', 'Ashby'], ['Darius', 'Cole']],
  L2: [['Frank', 'Moretti'], ['Tyrone', 'Banks'], ['Josh', 'Hendricks'], ['Rafael', 'Mendez'], ['Kevin', 'Stahl'], ['Bill', 'Yoder']],
  PV: [['Aaron', 'Fitch'], ['Mason', 'Greer'], ['Javier', 'Pena'], ['Lonnie', 'Suggs'], ['Trent', 'Hobart'], ['Calvin', 'Rusk'], ['Ned', 'Farrow']],
};
export const operatorNames = (branch) => OPERATOR_NAMES[branch];

// Customer accounts. tier A is the best price level; `limit` is the credit limit in dollars; `buys` steers what they order.
// A tax-exempt account has a resale or industrial processing exemption on file, or is a public body.
const C = (code, name, type, branch, address, city, state, zip, phone, domain, contact, o = {}) => ({
  code, name, type, branch, address, city, state, zip, phone, domain, contact,
  terms: o.terms || 'NET 30', tier: o.tier || 'C', limit: o.limit ?? 50000, taxExempt: Boolean(o.exempt), buys: o.buys || ['plate', 'bar'],
  ship: o.ship || 'DELIVERY', window: o.window || 'Mon-Fri 7am-3pm', notes: o.notes || null, po: o.po !== false, segment: o.segment || 'Fabricator',
});
export const CUSTOMERS = [
  // Lansing Steel (L2): structural and general fabrication
  C('GRANDRIVFAB', 'Grand River Fabricating', 'FABRICATOR', 'L2', '2140 N. Larch St.', 'Lansing', 'MI', '48906', '(517) 555-2140', 'grandriverfab.com', ['Dan', 'Kessel', 'Purchasing'], { tier: 'A', limit: 150000, buys: ['plate', 'structural', 'bar'], exempt: true }),
  C('MIDMISTRUCT', 'Mid-Michigan Structural Steel', 'FABRICATOR', 'L2', '4410 Aurelius Rd.', 'Holt', 'MI', '48842', '(517) 555-4410', 'midmistructural.com', ['Lori', 'Hanrahan', 'Project Buyer'], { tier: 'A', limit: 200000, buys: ['structural', 'plate', 'tube'], exempt: true, segment: 'Structural fabricator' }),
  C('CAPCITYWELD', 'Capitol City Welding & Fab', 'FABRICATOR', 'L2', '915 River St.', 'Lansing', 'MI', '48912', '(517) 555-0915', 'capcitywelding.com', ['Mike', 'Trombley', 'Owner'], { tier: 'C', limit: 25000, buys: ['bar', 'tube', 'plate'] }),
  C('SPARTANTRLR', 'Spartan Trailer Manufacturing', 'OEM', 'L2', '780 Kipp Rd.', 'Mason', 'MI', '48854', '(517) 555-0780', 'spartantrailermfg.com', ['Becky', 'Olmstead', 'Materials Manager'], { tier: 'A', limit: 175000, buys: ['tube', 'structural', 'sheet'], exempt: true, segment: 'Trailer OEM' }),
  C('SHIAWAG', 'Shiawassee Ag Equipment', 'OEM', 'L2', '1600 E. Main St.', 'Owosso', 'MI', '48867', '(989) 555-1600', 'shiawasseeag.com', ['Walt', 'Dykstra', 'Purchasing'], { tier: 'B', limit: 90000, buys: ['plate', 'bar', 'tube'], exempt: true, segment: 'Ag equipment maker' }),
  C('CLINTONMECH', 'Clinton County Mechanical', 'FABRICATOR', 'L2', '305 N. Whittemore St.', 'St. Johns', 'MI', '48879', '(989) 555-0305', 'clintonmech.com', ['Jill', 'Azzopardi', 'Office Manager'], { tier: 'C', limit: 30000, buys: ['sheet', 'stainless', 'aluminum'], segment: 'HVAC and mechanical contractor' }),
  C('GENESEECONV', 'Genesee Conveyor Systems', 'OEM', 'L2', '3390 Dort Hwy.', 'Flint', 'MI', '48507', '(810) 555-3390', 'geneseeconveyor.com', ['Raj', 'Bhatt', 'Buyer'], { tier: 'B', limit: 110000, buys: ['structural', 'tube', 'plate'], exempt: true, segment: 'Conveyor OEM' }),
  C('TRICOBRIDGE', 'Tri-County Bridge & Iron', 'FABRICATOR', 'L2', '6200 Millett Hwy.', 'Lansing', 'MI', '48917', '(517) 555-6200', 'tricountybridge.com', ['Stan', 'Wojcik', 'Estimator'], { tier: 'B', limit: 120000, buys: ['structural', 'plate'], segment: 'Bridge and iron contractor', terms: 'NET 45' }),
  // Jackson Steel (JX): bar, tool and die, truck bodies
  C('CASCADESTD', 'Cascades Tool & Die', 'FABRICATOR', 'JX', '1825 Wildwood Ave.', 'Jackson', 'MI', '49202', '(517) 555-1825', 'cascadestool.com', ['Gary', 'Pohl', 'Plant Manager'], { tier: 'B', limit: 60000, buys: ['toolsteel', 'bar', 'plate'], exempt: true, segment: 'Tool and die shop' }),
  C('IRISHHILLS', 'Irish Hills Fabrication', 'FABRICATOR', 'JX', '11350 Brooklyn Rd.', 'Brooklyn', 'MI', '49230', '(517) 555-1135', 'irishhillsfab.com', ['Tammy', 'Burkhart', 'Owner'], { tier: 'C', limit: 20000, buys: ['tube', 'bar', 'sheet'] }),
  C('SOMITRUCK', 'Southern Michigan Truck Body', 'OEM', 'JX', '2600 E. Michigan Ave.', 'Jackson', 'MI', '49202', '(517) 555-2600', 'somitruckbody.com', ['Neil', 'Ostrowski', 'Purchasing Agent'], { tier: 'A', limit: 140000, buys: ['sheet', 'aluminum', 'tube'], exempt: true, segment: 'Truck body OEM' }),
  C('LENAWEEFARM', 'Lenawee Farm Implement', 'OEM', 'JX', '4055 W. Maumee St.', 'Adrian', 'MI', '49221', '(517) 555-4055', 'lenaweeimplement.com', ['Hank', 'Schroeder', 'Buyer'], { tier: 'B', limit: 80000, buys: ['plate', 'bar', 'tube'], exempt: true, segment: 'Ag equipment maker' }),
  C('HURONVALSM', 'Huron Valley Sheet Metal', 'FABRICATOR', 'JX', '760 Phoenix Dr.', 'Ann Arbor', 'MI', '48108', '(734) 555-0760', 'huronvalleysm.com', ['Denise', 'Okafor', 'Purchasing'], { tier: 'B', limit: 70000, buys: ['sheet', 'stainless', 'aluminum'], segment: 'HVAC sheet metal shop' }),
  C('ALBIONMACH', 'Albion Machine & Hydraulics', 'FABRICATOR', 'JX', '1010 N. Eaton St.', 'Albion', 'MI', '49224', '(517) 555-1010', 'albionmachine.com', ['Rob', 'Fenwick', 'Shop Foreman'], { tier: 'C', limit: 35000, buys: ['bar', 'toolsteel', 'brass'] }),
  C('MAUMEEERECT', 'Maumee Bay Steel Erectors', 'FABRICATOR', 'JX', '5520 Enterprise Blvd.', 'Toledo', 'OH', '43612', '(419) 555-5520', 'maumeebaysteel.com', ['Pete', 'Garrison', 'Project Manager'], { tier: 'B', limit: 100000, buys: ['structural', 'plate'], segment: 'Steel erector', terms: 'NET 45' }),
  C('HILLSDALEPP', 'Hillsdale Precision Products', 'OEM', 'JX', '240 Industrial Dr.', 'Hillsdale', 'MI', '49242', '(517) 555-0240', 'hillsdaleprecision.com', ['Sue', 'Lindholm', 'Buyer'], { tier: 'B', limit: 65000, buys: ['bar', 'stainless', 'aluminum'], exempt: true }),
  C('WOLVPUMP', 'Wolverine Pump & Compressor', 'OEM', 'JX', '3301 Page Ave.', 'Jackson', 'MI', '49203', '(517) 555-3301', 'wolverinepump.com', ['Ken', 'Abbasi', 'Materials Planner'], { tier: 'A', limit: 130000, buys: ['bar', 'stainless', 'brass'], exempt: true, segment: 'Pump OEM' }),
  // Battle Creek (BC): laser sheet work, trailers, rail
  C('CEREALFAB', 'Cereal City Fabricators', 'FABRICATOR', 'BC', '455 Hill Brady Rd.', 'Battle Creek', 'MI', '49037', '(269) 555-0455', 'cerealcityfab.com', ['Jeff', 'Lundgren', 'General Manager'], { tier: 'A', limit: 125000, buys: ['sheet', 'plate', 'stainless'], exempt: true }),
  C('KZOOMETAL', 'Kalamazoo Valley Metalworks', 'FABRICATOR', 'BC', '2915 Millcork St.', 'Kalamazoo', 'MI', '49001', '(269) 555-2915', 'kzoovalleymetal.com', ['Anita', 'Deschamps', 'Purchasing'], { tier: 'B', limit: 85000, buys: ['sheet', 'aluminum', 'tube'] }),
  C('STJOETRLR', 'St. Joseph River Trailer Co.', 'OEM', 'BC', '1200 N. Centerville Rd.', 'Sturgis', 'MI', '49091', '(269) 555-1200', 'stjoetrailer.com', ['Vern', 'Yoder', 'Purchasing'], { tier: 'B', limit: 95000, buys: ['tube', 'structural', 'sheet'], exempt: true, segment: 'Trailer OEM' }),
  C('MICHIANACC', 'Michiana Coach Components', 'OEM', 'BC', '57440 County Road 3', 'Elkhart', 'IN', '46517', '(574) 555-5744', 'michianacoach.com', ['Lisa', 'Hostetler', 'Buyer'], { tier: 'A', limit: 160000, buys: ['aluminum', 'tube', 'sheet'], exempt: true, segment: 'RV component OEM' }),
  C('CALHOUNHVAC', 'Calhoun Heating & Cooling', 'FABRICATOR', 'BC', '118 W. Michigan Ave.', 'Marshall', 'MI', '49068', '(269) 555-0118', 'calhounhvac.com', ['Tim', 'Rasmussen', 'Owner'], { tier: 'D', limit: 12000, buys: ['sheet', 'aluminum'], segment: 'HVAC shop', po: false }),
  C('BRANCHGRAIN', 'Branch County Grain Systems', 'OEM', 'BC', '690 E. Chicago St.', 'Coldwater', 'MI', '49036', '(517) 555-0690', 'branchgrain.com', ['Dwight', 'Engel', 'Operations'], { tier: 'C', limit: 45000, buys: ['plate', 'sheet', 'structural'], exempt: true, segment: 'Grain handling equipment' }),
  C('SWMIRAIL', 'Southwest Michigan Rail Car Repair', 'FABRICATOR', 'BC', '80 Elm St.', 'Battle Creek', 'MI', '49014', '(269) 555-0080', 'swmirailcar.com', ['Carl', 'Bjornson', 'Shop Superintendent'], { tier: 'B', limit: 75000, buys: ['plate', 'structural', 'bar'] }),
  C('PORTAGEPROC', 'Portage Process Equipment', 'OEM', 'BC', '6800 Sprinkle Rd.', 'Portage', 'MI', '49002', '(269) 555-6800', 'portageprocess.com', ['Erin', 'Castellano', 'Senior Buyer'], { tier: 'A', limit: 180000, buys: ['stainless', 'plate', 'tube'], exempt: true, segment: 'Process equipment OEM' }),
  C('NINDSTAMP', 'Northern Indiana Stamping', 'OEM', 'BC', '3015 W. Western Ave.', 'South Bend', 'IN', '46619', '(574) 555-3015', 'nindianastamping.com', ['Greg', 'Paczkowski', 'Materials'], { tier: 'B', limit: 90000, buys: ['sheet', 'bar'], exempt: true }),
  // Charlotte (CT): heavy plate, laser, waterjet
  C('EATONRAPFAB', 'Eaton Rapids Steel Fabricating', 'FABRICATOR', 'CT', '520 Dexter Rd.', 'Eaton Rapids', 'MI', '48827', '(517) 555-0520', 'eatonrapidsfab.com', ['Bruce', 'Halvorsen', 'Owner'], { tier: 'B', limit: 70000, buys: ['plate', 'structural', 'bar'] }),
  C('THORNAPPLE', 'Thornapple Manufacturing', 'OEM', 'CT', '1500 W. State St.', 'Hastings', 'MI', '49058', '(269) 555-1500', 'thornapplemfg.com', ['Paula', 'Greco', 'Purchasing Manager'], { tier: 'A', limit: 150000, buys: ['plate', 'sheet', 'stainless'], exempt: true }),
  C('WMIWATERJET', 'West Michigan Waterjet & Laser', 'FABRICATOR', 'CT', '3550 Roger B. Chaffee Blvd.', 'Grand Rapids', 'MI', '49548', '(616) 555-3550', 'wmiwaterjet.com', ['Sam', 'DeVries', 'Buyer'], { tier: 'B', limit: 85000, buys: ['plate', 'aluminum', 'stainless'], exempt: true }),
  C('FURNCITYMP', 'Furniture City Metal Products', 'OEM', 'CT', '1045 Godfrey Ave. SW', 'Grand Rapids', 'MI', '49503', '(616) 555-1045', 'furniturecitymetal.com', ['Holly', 'Vanderveen', 'Buyer'], { tier: 'B', limit: 100000, buys: ['sheet', 'tube', 'aluminum'], exempt: true, segment: 'Office furniture OEM' }),
  C('CHARINDCON', 'Charlotte Industrial Contractors', 'FABRICATOR', 'CT', '733 Packard Hwy.', 'Charlotte', 'MI', '48813', '(517) 555-0733', 'charlotteindustrial.com', ['Ed', 'Mulcahy', 'Superintendent'], { tier: 'C', limit: 40000, buys: ['structural', 'plate', 'tube'], segment: 'Industrial contractor' }),
  C('EATONROADS', 'Eaton County Road Commission', 'FABRICATOR', 'CT', '1112 Reynolds Rd.', 'Charlotte', 'MI', '48813', '(517) 555-1112', 'eatonroads.org', ['Joan', 'Petrie', 'Equipment Superintendent'], { tier: 'C', limit: 30000, buys: ['plate', 'structural'], exempt: true, segment: 'County road commission', notes: 'Public body: exempt from sales tax. Purchase order required on every order.' }),
  C('GLEDGEMECH', 'Grand Ledge Mechanical Contractors', 'FABRICATOR', 'CT', '905 N. Clinton St.', 'Grand Ledge', 'MI', '48837', '(517) 555-0905', 'gledgemechanical.com', ['Rick', 'Sandoval', 'Project Manager'], { tier: 'C', limit: 35000, buys: ['tube', 'stainless', 'sheet'], segment: 'Mechanical contractor' }),
  C('LOOKGLASSMW', 'Looking Glass Machine Works', 'FABRICATOR', 'CT', '412 E. River St.', 'Grand Ledge', 'MI', '48837', '(517) 555-0412', 'lookingglassmachine.com', ['Don', 'Fairchild', 'Owner'], { tier: 'C', limit: 25000, buys: ['bar', 'toolsteel', 'aluminum'] }),
  // Potterville (PV): plastics, aluminum, light fabrication
  C('PVPLASTICS', 'Potterville Plastics Machining', 'FABRICATOR', 'PV', '210 E. Lansing Rd.', 'Potterville', 'MI', '48876', '(517) 555-0210', 'pvplasticsmachining.com', ['Kim', 'Truong', 'Owner'], { tier: 'B', limit: 40000, buys: ['plastic', 'aluminum'], exempt: true }),
  C('IONIAAGFAB', 'Ionia Agricultural Fabrication', 'FABRICATOR', 'PV', '2800 S. State Rd.', 'Ionia', 'MI', '48846', '(616) 555-2800', 'ioniaagfab.com', ['Darrell', 'Koenig', 'Owner'], { tier: 'C', limit: 30000, buys: ['plate', 'tube', 'bar'], segment: 'Ag fabrication shop' }),
  C('PORTLANDFE', 'Portland Food Equipment', 'OEM', 'PV', '1330 E. Grand River Ave.', 'Portland', 'MI', '48875', '(517) 555-1330', 'portlandfoodequip.com', ['Maria', 'Lucero', 'Purchasing'], { tier: 'A', limit: 120000, buys: ['stainless', 'plastic', 'aluminum'], exempt: true, segment: 'Food equipment OEM' }),
  C('OLIVETSIGN', 'Olivet Sign & Display', 'FABRICATOR', 'PV', '455 S. Main St.', 'Olivet', 'MI', '49076', '(269) 555-0462', 'olivetsign.com', ['Chris', 'Appleby', 'Production Manager'], { tier: 'D', limit: 10000, buys: ['plastic', 'aluminum'], segment: 'Sign shop', po: false }),
  C('DIMONDALECT', 'Dimondale Custom Trailers', 'OEM', 'PV', '9870 Creyts Rd.', 'Dimondale', 'MI', '48821', '(517) 555-9870', 'dimondaletrailers.com', ['Justin', 'Farrell', 'Owner'], { tier: 'C', limit: 15000, buys: ['tube', 'structural', 'aluminum'], segment: 'Trailer builder' }),
  C('GLDOCKMAR', 'Great Lakes Dock & Marine', 'OEM', 'PV', '1765 Lakeshore Dr.', 'Muskegon', 'MI', '49441', '(231) 555-1765', 'gldockmarine.com', ['Nora', 'Lindstrom', 'Purchasing'], { tier: 'B', limit: 80000, buys: ['aluminum', 'stainless', 'plastic'], exempt: true, segment: 'Dock and lift OEM' }),
];

// Carriers used on shipments that do not go on a branch truck.
export const CARRIERS = [
  { code: 'CARR-GLFLAT', name: 'Great Lakes Flatbed Lines', city: 'Lansing', state: 'MI', phone: '(517) 555-7100' },
  { code: 'CARR-MIDLTL', name: 'Mid-State LTL Freight', city: 'Jackson', state: 'MI', phone: '(517) 555-7200' },
  { code: 'CARR-WOLVHS', name: 'Wolverine Hot Shot Delivery', city: 'Battle Creek', state: 'MI', phone: '(269) 555-7300' },
];
export const DRIVERS = { JX: ['Al Brinkman', 'Roy Castillo'], BC: ['Mel Hartwig', 'Jerome Fields'], CT: ['Gus Pedersen', 'Wes Larkin'], L2: ['Butch Novotny', 'Ike Dawson'], PV: ['Lyle Becker', 'Sam Ortiz'] };
export const TRUCKS = { JX: ['JX-12', 'JX-14'], BC: ['BC-07', 'BC-09'], CT: ['CT-21', 'CT-23', 'CT-26'], L2: ['L2-31', 'L2-34'], PV: ['PV-41', 'PV-42'] };

// Customer logins for the online store: the buyer at three accounts.
export const PORTAL_LOGINS = [
  { customer: 'GRANDRIVFAB', role: 'CUSTOMER_ADMIN', first: 'Dan', last: 'Kessel', title: 'Purchasing' },
  { customer: 'SOMITRUCK', role: 'CUSTOMER_BUYER', first: 'Neil', last: 'Ostrowski', title: 'Purchasing Agent' },
  { customer: 'PORTLANDFE', role: 'CUSTOMER_BUYER', first: 'Maria', last: 'Lucero', title: 'Purchasing' },
];

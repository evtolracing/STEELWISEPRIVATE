/**
 * Demo shop floor: one service-center location with four work centers and a
 * queue of scheduled jobs, so the schedule optimizer has real rows to plan.
 * Hours are relative to the moment the seed runs.
 */
export const demoOwner = { code: 'GLSS', name: 'Great Lakes Steel Supply', type: 'SERVICE_CENTER', city: 'Jackson', state: 'MI' };

export const demoLocation = { code: 'JKS', name: 'Jackson Service Center', type: 'WAREHOUSE', isBranch: true, city: 'Jackson', state: 'MI' };

export const demoWorkCenters = [
  { id: 'DEMO-WC-SAW-01', code: 'JKS-SAW-01', name: 'Saw #1', type: 'SAW', division: 'METALS' },
  { id: 'DEMO-WC-SAW-02', code: 'JKS-SAW-02', name: 'Saw #2', type: 'SAW', division: 'METALS' },
  { id: 'DEMO-WC-SHEAR-01', code: 'JKS-SHEAR-01', name: 'Shear #1', type: 'SHEAR', division: 'METALS' },
  { id: 'DEMO-WC-ROUTER-01', code: 'JKS-ROUTER-01', name: 'Router #1', type: 'ROUTER', division: 'PLASTICS' },
];

// dueInHours becomes the sales order's promised date.
export const demoOrders = [
  { id: 'DEMO-SO-001', orderNumber: 'SO-24101', dueInHours: 8, poReference: 'PO-44120' },
  { id: 'DEMO-SO-002', orderNumber: 'SO-24102', dueInHours: 20, poReference: 'PO-44187' },
  { id: 'DEMO-SO-003', orderNumber: 'SO-24103', dueInHours: 36, poReference: 'PO-44203' },
  { id: 'DEMO-SO-004', orderNumber: 'SO-24104', dueInHours: 60, poReference: 'PO-44251' },
];

// priority: 5 = HOT, 4 = HIGH, 3 = NORMAL, 1 = LOW. minutes = estimated run time.
export const demoJobs = [
  { id: 'DEMO-JOB-001', jobNumber: 'J-24101', orderId: 'DEMO-SO-001', operationType: 'SAW', priority: 5, minutes: 25, thicknessIn: 1.0, gradeOverride: '6061-T6', inputWeightLb: 640 },
  { id: 'DEMO-JOB-002', jobNumber: 'J-24102', orderId: 'DEMO-SO-001', operationType: 'SHEAR', priority: 5, minutes: 40, thicknessIn: 0.125, gradeOverride: 'A36', inputWeightLb: 4200 },
  { id: 'DEMO-JOB-003', jobNumber: 'J-24103', orderId: 'DEMO-SO-002', operationType: 'SAW', priority: 4, minutes: 90, thicknessIn: 2.0, gradeOverride: '4140', inputWeightLb: 1850 },
  { id: 'DEMO-JOB-004', jobNumber: 'J-24104', orderId: 'DEMO-SO-002', operationType: 'SHEAR', priority: 3, minutes: 120, thicknessIn: 0.06, gradeOverride: 'CQ', inputWeightLb: 9800 },
  { id: 'DEMO-JOB-005', jobNumber: 'J-24105', orderId: 'DEMO-SO-003', operationType: 'ROUTER', priority: 3, minutes: 75, thicknessIn: 0.5, gradeOverride: 'HDPE', inputWeightLb: 310 },
  { id: 'DEMO-JOB-006', jobNumber: 'J-24106', orderId: 'DEMO-SO-003', operationType: 'SAW', priority: 3, minutes: 180, thicknessIn: 3.0, gradeOverride: '1018', inputWeightLb: 5200 },
  { id: 'DEMO-JOB-007', jobNumber: 'J-24107', orderId: 'DEMO-SO-004', operationType: 'SHEAR', priority: 1, minutes: 240, thicknessIn: 0.25, gradeOverride: 'A36', inputWeightLb: 15000 },
  { id: 'DEMO-JOB-008', jobNumber: 'J-24108', orderId: 'DEMO-SO-004', operationType: 'ROUTER', priority: 4, minutes: 150, thicknessIn: 0.25, gradeOverride: 'ACRYLIC', inputWeightLb: 180 },
  { id: 'DEMO-JOB-009', jobNumber: 'J-24109', orderId: 'DEMO-SO-002', operationType: 'SAW', priority: 3, minutes: 210, thicknessIn: 1.5, gradeOverride: '304', inputWeightLb: 2700 },
  { id: 'DEMO-JOB-010', jobNumber: 'J-24110', orderId: null, operationType: 'LASER', priority: 3, minutes: 60, thicknessIn: 0.188, gradeOverride: 'A36', inputWeightLb: 900 },
];

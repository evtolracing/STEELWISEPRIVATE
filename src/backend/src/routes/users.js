import { userChangeDenial, visibleUsersWhere, noBranchWhere, hasNoBranch } from '../lib/userAdminRules.js';
import { Router } from 'express';
import prisma from '../lib/db.js';
import { hashPassword } from '../lib/passwords.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { ci } from '../lib/dbText.js';
import { CUSTOMER_ROLES } from '../lib/customerScope.js';
import { allRoles, can, forgetUser } from '../lib/roleStore.js';
import { roleGiftDenial } from '../lib/userAccessRules.js';

/**
 * Extra roles count since the role matrix (phase 4): a role being added must be one the giver may give
 * (lib/userAccessRules.js). Roles the person already holds may stay. Returns a sentence, or null.
 */
async function extraRolesDenial(req, roleIds, heldIds = []) {
  if (!Array.isArray(roleIds) || !roleIds.length) return null;
  const { byId } = await allRoles();
  // With the matrix switched off or unreadable no extra role counts, so there is nothing to judge.
  if (!Object.keys(byId).length) return null;
  for (const id of roleIds) {
    if (heldIds.includes(id)) continue;
    const no = roleGiftDenial({ id: req.user.id, grants: req.access.grants }, byId[id]);
    if (no) return no;
  }
  return null;
}

/**
 * The customer account for a login: required for customer roles (an
 * organization id or code), cleared for everyone else.
 * Returns { customerId } or { error }.
 */
async function resolveLoginCustomer(role, customerId) {
  if (!CUSTOMER_ROLES.has(role)) return { customerId: null };
  if (!customerId) return { error: 'Pick the customer account this login buys for' };
  const key = String(customerId);
  const org = await prisma.organization.findFirst({ where: { OR: [{ id: key }, { code: key }] }, select: { id: true } });
  return org ? { customerId: org.id } : { error: 'Customer account not found' };
}

// What a login's screen needs of a role. Named columns, so a login still loads while a database update that adds role columns is waiting.
const ROLE_BRIEF = { id: true, name: true, displayName: true, description: true, isSystem: true, isActive: true };

const router = Router();

/**
 * A login as another person may see it (Y-015). The password hash never leaves. The sign-in guards
 * (wrong-password count, pause, session cut-off) are for the people who manage logins only: a colleague
 * looking up a name does not learn whose login is being guessed at.
 */
const LOGIN_MANAGERS = new Set(['SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN', 'BRANCH_MANAGER']);
export function forViewer(user, viewer, manages = LOGIN_MANAGERS.has(viewer?.role)) {
  // eslint-disable-next-line no-unused-vars
  const { passwordHash, failedLoginCount, lockedUntil, tokensValidAfter, ...rest } = user;
  return manages || viewer?.id === user.id ? { ...rest, failedLoginCount, lockedUntil, tokensValidAfter } : rest;
}

// ==================== USER CRUD ====================

// GET /api/users - List all users (with filtering)
router.get('/', authenticate, async (req, res) => {
  try {
    const { 
      search, 
      role, 
      organizationId, 
      isActive,
      locationId,
      page = 1, 
      limit = 50 
    } = req.query;

    const where = {
      organizationId: req.user.organizationId, // Tenant isolation
    };

    // Search by name or email
    if (search) {
      where.OR = [
        { firstName: { contains: search, ...ci } },
        { lastName: { contains: search, ...ci } },
        { email: { contains: search, ...ci } },
      ];
    }

    // A person held to branches sees the people of those branches only.
    const seen = visibleUsersWhere(req.user);
    if (seen) where.AND = [seen];
    // Staff with no branch, counted among everyone this person may see (not among the page or the search).
    const lost = { organizationId: req.user.organizationId, AND: [...(seen ? [seen] : []), noBranchWhere()] };
    if (req.query.noBranch === 'true') where.AND = [...(where.AND || []), noBranchWhere()];

    if (role) where.role = role;
    if (isActive !== undefined) where.isActive = isActive === 'true';
    
    // Filter by location
    if (locationId) {
      where.userLocations = {
        some: { locationId }
      };
    }

    const [users, total, noBranchCount] = await Promise.all([
      prisma.user.findMany({
        where,
        include: {
          organization: { select: { id: true, name: true, code: true } },
          customer: { select: { id: true, name: true, code: true } },
          homeLocation: { select: { id: true, name: true, code: true } },
          userRoles: {
            include: {
              role: { select: { id: true, name: true, displayName: true } }
            }
          },
          userLocations: {
            include: {
              location: { select: { id: true, name: true, code: true } }
            }
          },
          userDivisions: {
            include: {
              division: { select: { id: true, name: true, code: true } }
            }
          }
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (parseInt(page) - 1) * parseInt(limit),
        take: parseInt(limit),
      }),
      prisma.user.count({ where }),
      prisma.user.count({ where: lost }),
    ]);

    // Remove password hash from response
    const sanitizedUsers = users.map((u) => ({ ...forViewer(u, req.user, can(req, 'adminUsers:edit')), noBranch: hasNoBranch(u) }));

    res.json({
      users: sanitizedUsers,
      noBranchCount,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// GET /api/users/:id - Get single user. The lists below (/locations,
// /divisions) are declared later, so pass those names on to them.
const LIST_PATHS = new Set(['locations', 'divisions']);
router.get('/:id', authenticate, async (req, res, next) => {
  if (LIST_PATHS.has(req.params.id)) return next();
  try {
    const user = await prisma.user.findFirst({
      where: {
        id: req.params.id,
        organizationId: req.user.organizationId,
        AND: [visibleUsersWhere(req.user) || {}],
      },
      include: {
        organization: true,
        homeLocation: true,
        userRoles: { include: { role: { select: ROLE_BRIEF } } },
        userLocations: {
          include: { location: true }
        },
        userDivisions: {
          include: { division: true }
        }
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json(forViewer(user, req.user, can(req, 'adminUsers:edit')));
  } catch (error) {
    console.error('Error fetching user:', error);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// POST /api/users - Create new user
router.post('/', authenticate, requireRole('SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN', 'BRANCH_MANAGER'), async (req, res) => {
  try {
    const {
      email,
      password,
      firstName,
      lastName,
      role,
      title,
      phone,
      homeLocationId,
      locationIds = [],
      divisionIds = [],
      roleIds = [],
      customerId
    } = req.body;

    // Validate required fields
    if (!email || !password || !firstName || !lastName || !role) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const denial = userChangeDenial(req.user, null, { role, homeLocationId, locationIds, roleIds });
    if (denial) return res.status(403).json({ error: denial });
    const giftDenial = await extraRolesDenial(req, roleIds);
    if (giftDenial) return res.status(400).json({ error: giftDenial });
    const link = await resolveLoginCustomer(role, customerId);
    if (link.error) return res.status(400).json({ error: link.error });

    // Check if email already exists
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    const passwordHash = await hashPassword(password, 10);

    // The login and the record of who created it are saved together (B-010).
    const user = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        passwordHash,
        firstName,
        lastName,
        role,
        title,
        phone,
        organizationId: req.user.organizationId,
        customerId: link.customerId,
        homeLocationId,
        userLocations: locationIds.length > 0 ? {
          create: locationIds.map((locationId, idx) => ({
            locationId,
            isPrimary: idx === 0
          }))
        } : undefined,
        userDivisions: divisionIds.length > 0 ? {
          create: divisionIds.map(divisionId => ({ divisionId }))
        } : undefined,
        userRoles: roleIds.length > 0 ? {
          create: roleIds.map(roleId => ({
            roleId,
            grantedBy: req.user.id
          }))
        } : undefined
      },
      include: {
        organization: true,
        customer: { select: { id: true, name: true, code: true } },
        homeLocation: true,
        userLocations: { include: { location: true } },
        userDivisions: { include: { division: true } },
        userRoles: { include: { role: { select: ROLE_BRIEF } } }
      }
    });

    // Log audit event
    await tx.auditLog.create({
      data: {
        tenantId: req.user.organizationId,
        category: 'DATA',
        eventType: 'CREATE',
        userId: req.user.id,
        resourceType: 'User',
        resourceId: user.id,
        action: 'user.create',
        details: { email, role, firstName, lastName }
      }
    });
    return user;
    });

    const { passwordHash: _, ...sanitizedUser } = user;
    res.status(201).json(sanitizedUser);
  } catch (error) {
    console.error('Error creating user:', error);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// PUT /api/users/:id - Update user
router.put('/:id', authenticate, requireRole('SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN', 'BRANCH_MANAGER'), async (req, res) => {
  try {
    const { id } = req.params;
    const {
      firstName,
      lastName,
      role,
      title,
      phone,
      homeLocationId,
      isActive,
      locationIds,
      divisionIds,
      roleIds,
      customerId
    } = req.body;

    // Verify user exists and belongs to same org
    const existingUser = await prisma.user.findFirst({
      where: { id, organizationId: req.user.organizationId },
      include: { userLocations: { select: { locationId: true } } }
    });

    if (!existingUser) {
      return res.status(404).json({ error: 'User not found' });
    }
    const denial = userChangeDenial(req.user, existingUser, { role, homeLocationId, locationIds, roleIds });
    if (denial) return res.status(403).json({ error: denial });
    if (roleIds !== undefined) {
      const held = await prisma.userRoleAssignment.findMany({ where: { userId: id }, select: { roleId: true } });
      const giftDenial = await extraRolesDenial(req, roleIds, held.map((h) => h.roleId));
      if (giftDenial) return res.status(400).json({ error: giftDenial });
    }

    // Build update data
    const updateData = {};
    if (firstName !== undefined) updateData.firstName = firstName;
    if (lastName !== undefined) updateData.lastName = lastName;
    if (role !== undefined) updateData.role = role;
    if (title !== undefined) updateData.title = title;
    if (phone !== undefined) updateData.phone = phone;
    if (homeLocationId !== undefined) updateData.homeLocationId = homeLocationId;
    if (isActive !== undefined) updateData.isActive = isActive;
    // Switching a login off ends its sign-ins, so switching it back on later does not revive an old token (Y-001).
    if (isActive === false && existingUser.isActive !== false) updateData.tokensValidAfter = new Date();
    if (role !== undefined || customerId !== undefined) {
      const link = await resolveLoginCustomer(role ?? existingUser.role, customerId !== undefined ? customerId : existingUser.customerId);
      if (link.error) return res.status(400).json({ error: link.error });
      updateData.customerId = link.customerId;
    }

    // One step (B-010): the user, their branches, divisions and roles, and the audit record change
    // together or not at all. A half-saved change here would leave a login with the wrong branches.
    const user = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: updateData,
    });

    // Update location assignments if provided
    if (locationIds !== undefined) {
      await tx.userLocation.deleteMany({ where: { userId: id } });
      if (locationIds.length > 0) {
        await tx.userLocation.createMany({
          data: locationIds.map((locationId, idx) => ({
            userId: id,
            locationId,
            isPrimary: idx === 0
          }))
        });
      }
    }

    // Update division assignments if provided
    if (divisionIds !== undefined) {
      await tx.userDivision.deleteMany({ where: { userId: id } });
      if (divisionIds.length > 0) {
        await tx.userDivision.createMany({
          data: divisionIds.map(divisionId => ({
            userId: id,
            divisionId
          }))
        });
      }
    }

    // Update role assignments if provided
    if (roleIds !== undefined) {
      await tx.userRoleAssignment.deleteMany({ where: { userId: id } });
      if (roleIds.length > 0) {
        await tx.userRoleAssignment.createMany({
          data: roleIds.map(roleId => ({
            userId: id,
            roleId,
            grantedBy: req.user.id
          }))
        });
      }
    }

    // Log audit event
    await tx.auditLog.create({
      data: {
        tenantId: req.user.organizationId,
        category: 'DATA',
        eventType: 'UPDATE',
        userId: req.user.id,
        resourceType: 'User',
        resourceId: id,
        action: 'user.update',
        details: updateData
      }
    });
    // Read back after the assignments, so the reply shows what was saved.
    return tx.user.findUnique({
      where: { id },
      include: {
        organization: true,
        customer: { select: { id: true, name: true, code: true } },
        homeLocation: true,
        userLocations: { include: { location: true } },
        userDivisions: { include: { division: true } },
        userRoles: { include: { role: { select: ROLE_BRIEF } } }
      }
    });
    });

    // A custom main role stands on the built-in role the login carried: a new role here ends it.
    if (role !== undefined && role !== existingUser.role) await prisma.userPrimaryRole.deleteMany({ where: { userId: id } }).catch(() => {});
    forgetUser(id);

    // Re-fetch with all relations
    const updatedUser = await prisma.user.findUnique({
      where: { id },
      include: {
        organization: true,
        customer: { select: { id: true, name: true, code: true } },
        homeLocation: true,
        userLocations: { include: { location: true } },
        userDivisions: { include: { division: true } },
        userRoles: { include: { role: { select: ROLE_BRIEF } } }
      }
    });

    const { passwordHash, ...sanitizedUser } = updatedUser;
    res.json(sanitizedUser);
  } catch (error) {
    console.error('Error updating user:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// DELETE /api/users/:id - Soft delete (deactivate) user
router.delete('/:id', authenticate, requireRole('SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN'), async (req, res) => {
  try {
    const { id } = req.params;

    // Verify user exists and belongs to same org
    const existingUser = await prisma.user.findFirst({
      where: { id, organizationId: req.user.organizationId }
    });

    if (!existingUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    const refusal = userChangeDenial(req.user, existingUser, {});
    if (refusal) return res.status(403).json({ error: refusal });
    // Prevent self-deletion
    if (id === req.user.id) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    // Soft delete - just deactivate
    // The change and its audit record are one step (B-010).
    await prisma.$transaction([
      prisma.user.update({
      where: { id },
      data: { isActive: false, tokensValidAfter: new Date() }
    }),
      prisma.auditLog.create({
      data: {
        tenantId: req.user.organizationId,
        category: 'DATA',
        eventType: 'DELETE',
        userId: req.user.id,
        resourceType: 'User',
        resourceId: id,
        action: 'user.delete',
        details: { email: existingUser.email }
      }
    }),
    ]);

    res.json({ success: true, message: 'User deactivated' });
  } catch (error) {
    console.error('Error deleting user:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// POST /api/users/:id/reset-password - Reset user password (admin)
router.post('/:id/reset-password', authenticate, requireRole('SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN'), async (req, res) => {
  try {
    const { id } = req.params;
    const { newPassword } = req.body;

    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const existingUser = await prisma.user.findFirst({
      where: { id, organizationId: req.user.organizationId }
    });

    if (!existingUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    const refusal = userChangeDenial(req.user, existingUser, {});
    if (refusal) return res.status(403).json({ error: refusal });
    const passwordHash = await hashPassword(newPassword, 10);
    // The change and its audit record are one step (B-010).
    await prisma.$transaction([
      // Every sign-in of this login ends: whoever held it must sign in with the new password (Y-001).
      prisma.user.update({
      where: { id },
      data: { passwordHash, tokensValidAfter: new Date(), failedLoginCount: 0, lockedUntil: null }
    }),
      prisma.auditLog.create({
      data: {
        tenantId: req.user.organizationId,
        category: 'AUTH',
        eventType: 'PASSWORD_RESET',
        userId: req.user.id,
        targetUserId: id,
        resourceType: 'User',
        resourceId: id,
        action: 'user.password_reset'
      }
    }),
    ]);

    res.json({ success: true, message: 'Password reset successfully' });
  } catch (error) {
    console.error('Error resetting password:', error);
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

// Roles and their permissions: routes/roles.js (mounted at /api/users/roles).

// ==================== ENUMS & OPTIONS ====================

// GET /api/users/enums/roles - Get available UserRole enum values
router.get('/enums/roles', (req, res) => {
  const roles = [
    // System
    { value: 'SUPER_ADMIN', label: 'Super Admin', category: 'System' },
    { value: 'TENANT_OWNER', label: 'Tenant Owner', category: 'System' },
    
    // Executive
    { value: 'EXECUTIVE', label: 'Executive', category: 'Executive' },
    { value: 'CFO', label: 'CFO', category: 'Executive' },
    { value: 'COO', label: 'COO', category: 'Executive' },
    { value: 'CIO', label: 'CIO', category: 'Executive' },
    
    // Division/Branch
    { value: 'DIVISION_DIRECTOR', label: 'Division Director', category: 'Management' },
    { value: 'BRANCH_MANAGER', label: 'Location Manager', category: 'Management' },
    
    // Sales
    { value: 'SALES_DIRECTOR', label: 'Sales Director', category: 'Sales' },
    { value: 'SALES_REP', label: 'Sales Representative', category: 'Sales' },
    { value: 'CSR', label: 'Customer Service Rep', category: 'Sales' },
    { value: 'ESTIMATOR', label: 'Estimator', category: 'Sales' },
    { value: 'CREDIT_MANAGER', label: 'Credit Manager', category: 'Sales' },
    
    // Operations
    { value: 'OPS_MANAGER', label: 'Operations Manager', category: 'Operations' },
    { value: 'PRODUCTION_MANAGER', label: 'Production Manager', category: 'Operations' },
    { value: 'SCHEDULER', label: 'Scheduler', category: 'Operations' },
    { value: 'INVENTORY_MANAGER', label: 'Inventory Manager', category: 'Operations' },
    { value: 'BUYER', label: 'Buyer', category: 'Operations' },
    { value: 'WORKCENTER_LEAD', label: 'Work Center Lead', category: 'Operations' },
    
    // Shop Floor
    { value: 'OPERATOR_SAW', label: 'Saw Operator', category: 'Shop Floor' },
    { value: 'OPERATOR_ROUTER', label: 'Router Operator', category: 'Shop Floor' },
    { value: 'OPERATOR_SHEAR', label: 'Shear Operator', category: 'Shop Floor' },
    { value: 'OPERATOR_PLASMA', label: 'Plasma Operator', category: 'Shop Floor' },
    { value: 'OPERATOR_GENERAL', label: 'General Operator', category: 'Shop Floor' },
    { value: 'MATERIAL_HANDLER', label: 'Material Handler', category: 'Shop Floor' },
    { value: 'RECEIVING_CLERK', label: 'Receiving Clerk', category: 'Shop Floor' },
    { value: 'SHIPPING_COORDINATOR', label: 'Shipping Coordinator', category: 'Shop Floor' },
    { value: 'PACKAGING_LEAD', label: 'Packaging Lead', category: 'Shop Floor' },
    
    // Quality
    { value: 'QC_MANAGER', label: 'QC Manager', category: 'Quality' },
    { value: 'QC_INSPECTOR', label: 'QC Inspector', category: 'Quality' },
    
    // Support
    { value: 'MAINTENANCE_MANAGER', label: 'Maintenance Manager', category: 'Support' },
    { value: 'INTEGRATION_ADMIN', label: 'Integration Admin', category: 'IT' },
    { value: 'DATA_ANALYST', label: 'Data Analyst', category: 'IT' },
    { value: 'SUPPORT_AGENT', label: 'Support Agent', category: 'Support' },
    { value: 'AUDITOR', label: 'Auditor', category: 'Support' },
    
    // External Portal
    { value: 'CUSTOMER_ADMIN', label: 'Customer Admin', category: 'External' },
    { value: 'CUSTOMER_BUYER', label: 'Customer Buyer', category: 'External' },
    { value: 'CUSTOMER_VIEWER', label: 'Customer Viewer', category: 'External' },
    { value: 'SUPPLIER_USER', label: 'Supplier User', category: 'External' },
    { value: 'CARRIER_USER', label: 'Carrier User', category: 'External' },
    
    // Legacy
    { value: 'ADMIN', label: 'Admin (Legacy)', category: 'Legacy' },
    { value: 'VIEWER', label: 'Viewer', category: 'Legacy' },
  ];

  res.json(roles);
});

// GET /api/users/locations - Get locations for assignment
router.get('/locations', authenticate, async (req, res) => {
  try {
    const locations = await prisma.location.findMany({
      where: { 
        isActive: true,
        isBranch: true,
        ownerId: req.user.organizationId
      },
      select: { id: true, code: true, name: true, type: true },
      orderBy: { name: 'asc' }
    });
    res.json(locations);
  } catch (error) {
    console.error('Error fetching locations:', error);
    res.status(500).json({ error: 'Failed to fetch locations' });
  }
});

// GET /api/users/divisions - Get divisions for assignment
router.get('/divisions', authenticate, async (req, res) => {
  try {
    const divisions = await prisma.division.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' }
    });
    res.json(divisions);
  } catch (error) {
    console.error('Error fetching divisions:', error);
    res.status(500).json({ error: 'Failed to fetch divisions' });
  }
});

export default router;

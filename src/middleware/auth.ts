import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { verifySessionToken } from '../lib/cryptoAuth.ts';
import {
  findUserByFirebaseIdentity,
  findUserById,
  type UserWithVault,
} from '../db/store.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  authUser?: UserWithVault;
}

export const requireFirebaseToken = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token);
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

export async function authenticateBearerToken(token: string): Promise<UserWithVault | null> {
  const clean = token.trim();
  if (!clean) return null;
  try {
    const uid = verifySessionToken(clean);
    if (!uid) return null;
    const appUser = await findUserById(uid);
    if (!appUser || appUser.status !== 'active') return null;
    return appUser;
  } catch {
    return null;
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    // Only app-signed session tokens from admin-created username/password accounts
    const uid = verifySessionToken(token);
    if (!uid) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const appUser = await findUserById(uid);
    if (!appUser || appUser.status !== 'active') {
      res.status(401).json({ error: 'Invalid or suspended account' });
      return;
    }
    req.authUser = appUser;
    next();
  } catch (error) {
    console.error('Authentication check failed:', error);
    res.status(401).json({ error: 'Authentication failed' });
  }
};

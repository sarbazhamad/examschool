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
    // 1. Firebase ID Token (3-part JWT)
    if (token.split('.').length === 3) {
      const decoded = await adminAuth.verifyIdToken(token);
      req.user = decoded;
      const appUser = await findUserByFirebaseIdentity(decoded.uid, decoded.email);
      if (!appUser || appUser.status !== 'active') {
        res.status(401).json({ error: 'Account not registered or suspended' });
        return;
      }
      req.authUser = appUser;
      next();
      return;
    }

    // 2. App-signed session token for username/password badge credentials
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

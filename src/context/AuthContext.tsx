import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { FIELD_LIMITS } from '../types/evently';
import type { UserProfile } from '../types/evently';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (params: {
    name: string;
    email: string;
    password: string;
    role: 'ATTENDEE' | 'ORGANIZER';
    phone?: string;
    organization?: string;
  }) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let unsubProfile: (() => void) | undefined;

    const unsubAuth = onAuthStateChanged(auth, (user) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = undefined;
      }

      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setLoading(false);
        return;
      }

      const userRef = doc(db, 'users', user.uid);
      unsubProfile = onSnapshot(
        userRef,
        (snap) => {
          if (snap.exists()) {
            setProfile(snap.data() as UserProfile);
          } else {
            setProfile({
              uid: user.uid,
              name: user.displayName || user.email?.split('@')[0] || 'Member',
              email: user.email || '',
              role: 'ATTENDEE',
            });
          }
          setLoading(false);
        },
        (err) => {
          setLoading(false);
          handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
        }
      );
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const register = useCallback(
    async ({
      name,
      email,
      password,
      role,
      phone,
      organization,
    }: {
      name: string;
      email: string;
      password: string;
      role: 'ATTENDEE' | 'ORGANIZER';
      phone?: string;
      organization?: string;
    }) => {
      const cleanName = name.trim().slice(0, FIELD_LIMITS.NAME_MAX);
      const cleanEmail = email.trim().toLowerCase();
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);

      await updateProfile(cred.user, { displayName: cleanName });

      const userPayload: Record<string, unknown> = {
        uid: cred.user.uid,
        name: cleanName,
        email: cleanEmail,
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (phone?.trim()) userPayload.phone = phone.trim().slice(0, FIELD_LIMITS.PHONE_MAX);
      if (organization?.trim()) userPayload.organization = organization.trim().slice(0, FIELD_LIMITS.ORG_MAX);

      try {
        await setDoc(doc(db, 'users', cred.user.uid), userPayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${cred.user.uid}`);
      }

      try {
        const safeName = cleanName.length >= 2 ? cleanName : (cleanEmail.split('@')[0] || 'Member').slice(0, FIELD_LIMITS.NAME_MAX);
        await setDoc(doc(db, 'leads', `lead_signup_${cred.user.uid}`), {
          userId: cred.user.uid,
          name: safeName,
          email: cleanEmail.slice(0, 160),
          ...(phone?.trim() ? { phone: phone.trim().slice(0, FIELD_LIMITS.PHONE_MAX) } : {}),
          ...(organization?.trim() ? { organization: organization.trim().slice(0, FIELD_LIMITS.ORG_MAX) } : {}),
          source: 'SIGNUP',
          interestCategory: role,
          totalValue: 0,
          createdAt: serverTimestamp(),
        });
      } catch (leadErr) {
        console.error('Signup lead capture failed:', leadErr);
      }

      await sendEmailVerification(cred.user);
    },
    []
  );

  const resetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const resendVerification = useCallback(async () => {
    if (auth.currentUser && !auth.currentUser.emailVerified) {
      await sendEmailVerification(auth.currentUser);
    }
  }, []);

  const refreshVerification = useCallback(async () => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setFirebaseUser({ ...auth.currentUser } as User);
    return auth.currentUser.emailVerified;
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      profile,
      loading,
      login,
      register,
      resetPassword,
      resendVerification,
      refreshVerification,
      logout,
    }),
    [firebaseUser, profile, loading, login, register, resetPassword, resendVerification, refreshVerification, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

import { logOutFirebase, signInWithGoogle } from '../lib/firebase';
import type { DietaryTag, StudentPreferences, UserRole } from '../types';
import { apiRequest, setInMemorySessionToken } from './client';

export interface AuthResponse {
  token?: string;
  role: UserRole;
  userId: string;
  name: string;
  email: string;
  cardUid?: string;
}

export const authService = {
  async loginWithPassword(email: string, password: string): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (data.token) {
      setInMemorySessionToken(data.token);
    }
    return data;
  },

  async loginWithDemoAccount(emailOrRole: string): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ emailOrRole }),
    });
    if (data.token) {
      setInMemorySessionToken(data.token);
    }
    return data;
  },

  async loginWithGoogle(): Promise<AuthResponse> {
    const cred = await signInWithGoogle();
    const idToken = await cred.user.getIdToken();
    setInMemorySessionToken(null);
    return apiRequest<AuthResponse>('/api/auth/firebase', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
    });
  },

  async registerStudent(input: {
    name: string;
    email: string;
    rollNumber: string;
    department: string;
    password: string;
    pin: string;
  }): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (data.token) {
      setInMemorySessionToken(data.token);
    }
    return data;
  },

  async updateProfile(input: {
    name: string;
    department: string;
    dietaryPreferences: DietaryTag[];
    preferences: StudentPreferences;
  }): Promise<{ ok: boolean }> {
    return apiRequest('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  async logout(): Promise<void> {
    setInMemorySessionToken(null);
    try {
      await logOutFirebase();
    } catch {
      // Ignore if not signed in via Firebase
    }
  },
};

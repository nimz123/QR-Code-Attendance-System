export interface AuthUser {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'teacher' | 'student';
  photo?: string | null;
}

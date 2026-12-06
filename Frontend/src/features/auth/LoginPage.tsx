import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { Building } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { AuthApiError } from '../../api/auth';
import { ApiClientError } from '../../api/client';

const loginSchema = z.object({
  email: z.string().email('Enter a valid work email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

function describeLoginError(err: unknown): string {
  if (err instanceof AuthApiError || err instanceof ApiClientError) {
    if (err.status === 401 || err.status === 403) {
      return 'Invalid email or password. If your account is locked after repeated failures, try again in 15 minutes.';
    }
    if (err.status === 429) return 'Too many sign-in attempts. Please wait a minute and try again.';
    return err.message || 'Sign-in failed. Please try again.';
  }
  if (err instanceof Error && err.message === 'Failed to fetch') {
    return 'Cannot reach the server. Check that the backend is running.';
  }
  return 'Sign-in failed. Please try again.';
}

export function LoginPage() {
  const { signIn, sessionMessage, clearSessionMessage } = useAuth();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (values: LoginFormValues) => {
    setSubmitError(null);
    try {
      await signIn(values.email, values.password);
      navigate('/select-company');
    } catch (err) {
      setSubmitError(describeLoginError(err));
    }
  };

  const banner = submitError ?? sessionMessage;

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex items-center justify-center p-4">
      <div className="card-surface w-full max-w-md p-7">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="w-9 h-9 rounded-[6px] bg-[#0F2A43] flex items-center justify-center text-white">
            <Building className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[#0F172A]">Accounting Manager</h1>
            <p className="text-xs text-[#64748B]">Construction Accounting & Tax Compliance</p>
          </div>
        </div>

        <h2 className="text-base font-semibold text-[#0F172A] mb-1">Sign in to your workspace</h2>
        <p className="text-sm text-[#64748B] mb-5">Enter your company credentials to continue.</p>

        {banner && (
          <div className="mb-4 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 flex items-start justify-between gap-2">
            <span>{banner}</span>
            {sessionMessage && !submitError && (
              <button type="button" className="text-amber-700 underline text-xs" onClick={clearSessionMessage}>
                Dismiss
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-[#0F172A] mb-1">
              Work Email
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              {...register('email')}
              className="w-full h-10 px-3 text-sm bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none"
            />
            {errors.email && <p className="text-xs text-[#B91C1C] mt-1">{errors.email.message}</p>}
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-[#0F172A] mb-1">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              {...register('password')}
              className="w-full h-10 px-3 text-sm bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none"
            />
            {errors.password && <p className="text-xs text-[#B91C1C] mt-1">{errors.password.message}</p>}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full h-10 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] transition-colors disabled:opacity-60"
          >
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}

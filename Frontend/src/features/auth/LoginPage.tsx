import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { Building } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';

const loginSchema = z.object({
  email: z.string().email('Enter a valid work email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: 'amina@mlimaconstruction.co.tz',
      password: 'password123',
    },
  });

  const onSubmit = (values: LoginFormValues) => {
    signIn(values.email);
    navigate('/select-company');
  };

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex items-center justify-center p-4">
      <div className="card-surface w-full max-w-md p-7">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="w-9 h-9 rounded-[6px] bg-[#0F2A43] flex items-center justify-center text-white">
            <Building className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[#0F172A]">TAS Accounting</h1>
            <p className="text-xs text-[#64748B]">Construction Accounting & Tax Compliance</p>
          </div>
        </div>

        <h2 className="text-base font-semibold text-[#0F172A] mb-1">Sign in to your workspace</h2>
        <p className="text-sm text-[#64748B] mb-5">Enter your company credentials to continue.</p>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-[#0F172A] mb-1">
              Work Email
            </label>
            <input
              id="login-email"
              type="email"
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
              {...register('password')}
              className="w-full h-10 px-3 text-sm bg-white border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none"
            />
            {errors.password && <p className="text-xs text-[#B91C1C] mt-1">{errors.password.message}</p>}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full h-10 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] transition-colors"
          >
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}

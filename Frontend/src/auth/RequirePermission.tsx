import React from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from './AuthContext';
import type { Permission } from './permissions';

export function ForbiddenPage() {
  const navigate = useNavigate();
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="card-surface max-w-md w-full p-8 text-center">
        <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto mb-3" />
        <h1 className="text-lg font-semibold text-[#0F172A]">Access restricted</h1>
        <p className="text-sm text-[#64748B] mt-2">
          Your role does not have permission to view this page. Contact your company owner if you
          believe this is a mistake.
        </p>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="mt-5 px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px] hover:bg-[#174A8C]"
        >
          Go back
        </button>
      </div>
    </div>
  );
}

export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: React.ReactNode;
}) {
  const { can, companyId } = useAuth();
  if (!companyId) return <Navigate to="/select-company" replace />;
  if (!can(permission)) return <ForbiddenPage />;
  return <>{children}</>;
}

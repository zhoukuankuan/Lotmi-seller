import { ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Input } from '@/shared/ui/Fields';
import { useAuth } from './AuthContext';

export function AuthPage() {
  const { needsSetup, refetch } = useAuth();
  const [username, setUsername] = useState(needsSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsSetup ? '系统管理员' : '');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (needsSetup) {
        const { error } = await apiClient.POST('/api/auth/setup', {
          body: { username: username.trim(), display_name: displayName.trim(), password },
        });
        if (error) {
          setErrorMsg(extractErrorMessage(error, '初始化失败'));
          return;
        }
      } else {
        const { error } = await apiClient.POST('/api/auth/login', {
          body: { username: username.trim(), password },
        });
        if (error) {
          setErrorMsg(extractErrorMessage(error, '用户名或密码错误'));
          return;
        }
      }
      await refetch();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-sm p-6 shadow-md">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900">Lotmi 控制台</h1>
            <p className="text-xs text-slate-500">
              {needsSetup ? '首次启动：创建初始管理员账号' : '登录多店铺经营与利润工作台'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">用户名</label>
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="例如 admin"
              autoFocus
              required
            />
          </div>

          {needsSetup ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">显示名称</label>
              <Input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="例如 系统管理员"
                required
              />
            </div>
          ) : null}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">密码（可留空）</label>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsSetup ? '可留空（无密码）' : '无密码可直接点击登录'}
            />
          </div>

          {errorMsg ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errorMsg}
            </div>
          ) : null}

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? '提交中…' : needsSetup ? '创建管理员并进入系统' : '登录'}
          </Button>
        </form>
      </Card>
    </div>
  );
}

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';

function FormError({ text }: { text: string | null }) {
  return text ? <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{text}</div> : null;
}

export function ProfileModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [name, setName] = useState(user?.display_name ?? '');
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      const { error: err } = await apiClient.PATCH('/api/auth/me', { body: { display_name: name.trim() } });
      if (err) throw err;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['auth-status'] });
      onClose();
    },
    onError: (err) => setError(extractErrorMessage(err, '保存失败')),
  });

  return (
    <Modal open={open} title="个人资料" onClose={onClose} widthClass="max-w-sm">
      <form
        className="space-y-3.5"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setError(null);
          mutation.mutate();
        }}
      >
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">登录账号</label>
          <Input value={user?.username ?? ''} disabled />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">显示名称</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required autoFocus />
        </div>
        <FormError text={error} />
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={mutation.isPending || !name.trim()}>
            保存
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const mutation = useMutation({
    mutationFn: async () => {
      const { error: err } = await apiClient.POST('/api/auth/me/password', {
        body: { current_password: current, new_password: next },
      });
      if (err) throw err;
    },
    onSuccess: () => setDone(true),
    onError: (err) => setError(extractErrorMessage(err, '修改密码失败')),
  });

  const close = () => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setError(null);
    setDone(false);
    onClose();
  };

  return (
    <Modal open={open} title="修改密码" onClose={close} widthClass="max-w-sm">
      {done ? (
        <div className="space-y-4">
          <p className="text-[13px] text-foreground">密码已更新，下次登录请使用新密码。</p>
          <div className="flex justify-end">
            <Button onClick={close}>完成</Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3.5"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (next !== confirm) {
              setError('两次输入的新密码不一致');
              return;
            }
            setError(null);
            mutation.mutate();
          }}
        >
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">当前密码</label>
            <Input
              type="password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              placeholder="当前未设置密码可留空"
              autoComplete="current-password"
              autoFocus
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">新密码</label>
            <Input
              type="password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              placeholder="留空表示不设密码"
              autoComplete="new-password"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">确认新密码</label>
            <Input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </div>
          <FormError text={error} />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              确认修改
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

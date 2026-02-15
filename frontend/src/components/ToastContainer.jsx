import { useToast } from '../context/ToastContext';

export default function ToastContainer() {
  const { toasts } = useToast();
  return (
    <div className="toast-container" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.type}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}

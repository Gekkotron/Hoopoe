import { Link } from 'react-router-dom';
import { Logo } from '../Logo';
import { triggerLogoChirp } from '../../lib/logoChirp';

export function Brand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link to="/" onClick={onNavigate} className="flex items-center gap-2.5">
      <Logo size={28} className="text-accent shrink-0" onDoubleClick={triggerLogoChirp} />
      <div className="flex flex-col leading-none">
        <span className="display text-[20px] text-ink-50 tracking-tight">Hoopoe</span>
        <span className="display-italic text-[12px] text-ink-500 mt-0.5">Accounting</span>
      </div>
    </Link>
  );
}

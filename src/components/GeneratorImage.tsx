import { useState } from 'react';
import { Zap } from 'lucide-react';

interface GeneratorImageProps {
  src: string;
  alt: string;
  title?: string;
  subtitle?: string;
  className?: string;
}

export function GeneratorImage({ src, alt, title, subtitle, className = '' }: GeneratorImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-slate-200/70 to-slate-100 text-slate-600 p-6 ${className}`}
        role="img"
        aria-label={alt}
      >
        <div className="w-12 h-12 rounded-lg border border-slate-300 bg-white flex items-center justify-center mb-3">
          <Zap className="w-5 h-5 text-amber-600" aria-hidden="true" />
        </div>
        {title && <p className="text-sm font-semibold text-slate-900 text-center">{title}</p>}
        {subtitle && <p className="text-xs font-mono text-slate-500 mt-1 text-center">{subtitle}</p>}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

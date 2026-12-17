import React, { useState } from 'react';
import { ImageOff } from 'lucide-react';

interface DiagramImageProps {
  src: string;
  alt: string;
  className?: string;
}

export const DiagramImage: React.FC<DiagramImageProps> = ({ src, alt, className = '' }) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-6 text-slate-400 ${className}`}
      >
        <ImageOff className="h-6 w-6" />
        <span className="text-xs font-medium text-slate-500">{alt || 'Diagram'}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`rounded-lg border border-slate-200 bg-white object-contain ${className}`}
    />
  );
};

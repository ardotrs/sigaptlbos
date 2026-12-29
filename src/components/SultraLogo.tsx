import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';

export const SULTRA_LOGO_URL =
  'https://upload.wikimedia.org/wikipedia/commons/3/31/Coat_of_arms_of_Southeast_Sulawesi.svg?utm_source=id.wikipedia.org&utm_campaign=imageinfo&utm_content=original';

interface SultraLogoProps {
  className?: string;
  fallbackIconClassName?: string;
}

export function SultraLogo({
  className = 'w-8 h-8',
  fallbackIconClassName = 'w-5 h-5 text-amber-300',
}: SultraLogoProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <ShieldCheck className={fallbackIconClassName} />;
  }

  return (
    <img
      src={SULTRA_LOGO_URL}
      alt="Lambang Pemerintah Provinsi Sulawesi Tenggara"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} object-contain shrink-0`}
    />
  );
}

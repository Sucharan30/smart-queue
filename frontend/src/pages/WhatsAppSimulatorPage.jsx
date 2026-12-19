import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import WhatsAppFeedPanel from '../components/WhatsAppFeedPanel';

const WhatsAppSimulatorPage = () => {
  const { tokenId } = useParams();

  return (
    <div className="py-8 sm:py-10 max-w-2xl mx-auto px-4 sm:px-6 space-y-5">
      <div className="flex items-center justify-between">
        <Link
          to={tokenId ? `/track/${tokenId}` : '/track'}
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-teal-700"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Live Queue Tracker</span>
        </Link>
      </div>

      <WhatsAppFeedPanel tokenId={tokenId} />
    </div>
  );
};

export default WhatsAppSimulatorPage;

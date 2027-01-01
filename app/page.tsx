'use client';

import React, { useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import LandingHeader from '@/components/landing/LandingHeader';
import HeroSection from '@/components/landing/HeroSection';
import HowItWorks from '@/components/landing/HowItWorks';
import UserTypesSection from '@/components/landing/UserTypesSection';
import LeadersShowcase from '@/components/landing/LeadersShowcase';
import SafetyFaqSection from '@/components/landing/SafetyFaqSection';
import FinalCTA from '@/components/landing/FinalCTA';
import Footer from '@/components/landing/Footer';

export default function LandingPage() {
  const [waitlistMode, setWaitlistMode] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/waitlist', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data && typeof data.waitlistModeEnabled === 'boolean') {
          setWaitlistMode(data.waitlistModeEnabled);
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#FAF7F0] text-[#111614] antialiased selection:bg-[#FACC15]/40 selection:text-[#111614]">
        <LandingHeader waitlistMode={waitlistMode} />
        <main className="overflow-x-clip">
          <HeroSection waitlistMode={waitlistMode} />
          <HowItWorks />
          <UserTypesSection waitlistMode={waitlistMode} />
          <LeadersShowcase />
          <SafetyFaqSection />
          <FinalCTA waitlistMode={waitlistMode} />
        </main>
        <Footer />
      </div>
    </MotionConfig>
  );
}

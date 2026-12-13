import { Hero } from '@/components/sections/Hero'
import { FounderTeaser } from '@/components/sections/FounderTeaser'
import { Highlights } from '@/components/sections/Highlights'
import { CelebrationSpacesHome } from '@/components/sections/CelebrationSpacesHome'
import { WhyBougainvilla } from '@/components/sections/WhyBougainvilla'
import { SignatureExperiences } from '@/components/sections/SignatureExperiences'
import { LuxuryStaysPreview } from '@/components/sections/LuxuryStaysPreview'
import { LocationBlurb } from '@/components/sections/LocationBlurb'
import { EnquireForm } from '@/components/sections/EnquireForm'
import { Reveal } from '@/components/Reveal'
import { EditBridge } from '@/components/EditBridge'
import { getHomeContent } from '@/lib/content/home'

export default async function Home() {
  const home = await getHomeContent()

  return (
    <main>
      <EditBridge />
      {/* The landing video, carrying the hero and intro copy over it. */}
      <Hero content={home} />
      <Reveal><FounderTeaser content={home} /></Reveal>
      <Reveal><Highlights content={home} /></Reveal>
      <Reveal><CelebrationSpacesHome /></Reveal>
      <Reveal><WhyBougainvilla content={home} /></Reveal>
      <Reveal><SignatureExperiences content={home} /></Reveal>
      <Reveal><EnquireForm /></Reveal>
      <Reveal><LuxuryStaysPreview /></Reveal>
      <Reveal><LocationBlurb content={home} /></Reveal>
    </main>
  )
}

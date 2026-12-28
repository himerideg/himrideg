import React from "react";

const COPY = {
  en: {
    tagline: "Safe, trusted and affordable local taxi booking platform for Himachal.",
    company: "Company", home: "Home", about: "About", business: "Business", driver: "Driver Login",
    support: "Support", help: "Help Center", safety: "Safety", contact: "Contact",
    refund: "Cancellation & Refund", services: "Services", local: "Local Rides",
    outstation: "Outstation Taxi", airport: "Airport Transfer", tours: "Tour Packages",
    privacyTitle: "Privacy",
    privacyText: "HimRideG processes account, booking, location, driver verification and payment-related data for service operation, safety, fraud prevention, settlement and legal compliance. Sensitive payment and payout data is protected on the server. For access, correction, deletion or grievance requests, email himrideg@gmail.com.",
    privacyLink: "Read Privacy Policy", termsTitle: "Terms",
    termsText: "HimRideG is a technology platform connecting customers with independent licensed taxi drivers. The driver is responsible for the vehicle, permits, insurance, conduct and ride execution. Pickup, drop, passenger and contact details must be accurate. Fare is locked after driver-customer negotiation and customer acceptance; the locked fare remains due for a completed ride.",
    termsLink: "Read Terms of Use", rights: "All rights reserved.", bottomPrivacy: "Privacy",
    bottomTerms: "Terms", bottomRefund: "Refunds", bottomContact: "Contact",
    otpText: "Share the ride OTP only after verifying the driver and vehicle in person. Illegal goods, harassment, fraud, payment bypass, false bookings and account sharing are prohibited. In an emergency call 112 first; report issues with ride ID and proof to himrideg@gmail.com.",
    address: "HimRideG, Vill Racchiyara, PO Saperu, Teh Palampur, District Kangra, Himachal Pradesh 176061. Terms version: 23 September 2026."
  },
  hi: {
    tagline: "हिमाचल के लिए सुरक्षित, भरोसेमंद और किफायती स्थानीय टैक्सी बुकिंग मंच।",
    company: "कंपनी", home: "मुखपृष्ठ", about: "हमारे बारे में", business: "व्यवसाय", driver: "चालक लॉगिन",
    support: "सहायता", help: "सहायता केंद्र", safety: "सुरक्षा", contact: "संपर्क",
    refund: "रद्दीकरण और धनवापसी", services: "सेवाएँ", local: "स्थानीय यात्राएँ",
    outstation: "बाहरी शहर की टैक्सी", airport: "हवाई अड्डा यात्रा", tours: "यात्रा पैकेज",
    privacyTitle: "गोपनीयता",
    privacyText: "HimRideG सेवा संचालन, सुरक्षा, धोखाधड़ी की रोकथाम, भुगतान निपटान और कानूनी अनुपालन के लिए खाते, बुकिंग, स्थान, चालक सत्यापन और भुगतान से जुड़ी जानकारी का उपयोग करता है। संवेदनशील भुगतान जानकारी सर्वर पर सुरक्षित रखी जाती है। जानकारी देखने, सुधारने, हटाने या शिकायत के लिए himrideg@gmail.com पर लिखें।",
    privacyLink: "गोपनीयता नीति पढ़ें", termsTitle: "उपयोग के नियम",
    termsText: "HimRideG एक तकनीकी मंच है जो ग्राहकों को स्वतंत्र, लाइसेंसधारी टैक्सी चालकों से जोड़ता है। वाहन, परमिट, बीमा, व्यवहार और यात्रा पूरी करने की ज़िम्मेदारी चालक की है। पिकअप, ड्रॉप, यात्री और संपर्क विवरण सही देना आवश्यक है। चालक और ग्राहक की सहमति के बाद अंतिम किराया तय होता है और पूरी हुई यात्रा का तय किराया देय रहता है।",
    termsLink: "उपयोग के नियम पढ़ें", rights: "सर्वाधिकार सुरक्षित।", bottomPrivacy: "गोपनीयता",
    bottomTerms: "नियम", bottomRefund: "धनवापसी", bottomContact: "संपर्क",
    otpText: "यात्रा OTP केवल चालक और वाहन को आमने-सामने पहचानने के बाद ही बताएँ। अवैध सामान, उत्पीड़न, धोखाधड़ी, भुगतान से बचना, झूठी बुकिंग और खाता साझा करना प्रतिबंधित है। आपात स्थिति में पहले 112 पर कॉल करें; यात्रा ID और प्रमाण के साथ himrideg@gmail.com पर शिकायत करें।",
    address: "HimRideG, Vill Racchiyara, PO Saperu, Teh Palampur, District Kangra, Himachal Pradesh 176061. Terms version: 23 September 2026."
  }
};

function Footer({ language = "en" }) {
  const t = COPY[language] || COPY.en;
  return (
    <footer className="siteFooter" id="help">
      <div className="footerTop">
        <div className="footerBrand"><div className="brandMark">H</div><div><h2>HimRideG</h2><p>{t.tagline}</p></div></div>
        <div className="footerLinks">
          <div><h3>{t.company}</h3><a href="/">{t.home}</a><a href="#about">{t.about}</a><a href="/business/">{t.business}</a><a href="/driverlogin/">{t.driver}</a></div>
          <div><h3>{t.support}</h3><a href="/help/">{t.help}</a><a href="/safety/">{t.safety}</a><a href="/contact/">{t.contact}</a><a href="/refund-cancellation/">{t.refund}</a></div>
          <div><h3>{t.services}</h3><a href="/#home">{t.local}</a><a href="/#home">{t.outstation}</a><a href="/#home">{t.airport}</a><a href="/#home">{t.tours}</a></div>
        </div>
      </div>

      <div className="footerLegalSummary">
        <details id="privacy"><summary>{t.privacyTitle}</summary><div className="footerLegalDisclosure"><p>{t.privacyText}</p><a href="/privacy/">{t.privacyLink}</a></div></details>
        <details id="terms"><summary>{t.termsTitle}</summary><div className="footerLegalDisclosure"><p>{t.termsText}</p><p>{t.otpText}</p><a href="/terms/">{t.termsLink}</a></div></details>
        <details id="cancellation-refund"><summary>{t.refund}</summary><div className="footerLegalDisclosure"><p className="v90LangHideHi">Applicable cancellation/no-show fees are shown before booking confirmation. Eligible online refunds are processed to the original payment method according to gateway and bank timelines. Mandatory consumer and statutory rights are not removed.</p><p className="v90LangOnly-hi">{/* V90_FOOTER_REFUND_HINDI */}लागू रद्दीकरण/नो-शो शुल्क बुकिंग की पुष्टि से पहले दिखाए जाते हैं। पात्र ऑनलाइन रिफ़ंड गेटवे और बैंक की समय-सीमा के अनुसार मूल भुगतान माध्यम में भेजे जाते हैं। अनिवार्य उपभोक्ता और वैधानिक अधिकार समाप्त नहीं होते।</p><a href="/refund-cancellation/">{t.bottomRefund}</a></div></details>
        <details id="contact"><summary>{t.contact}</summary><div className="footerLegalDisclosure"><p>{t.address}</p><a href="mailto:himrideg@gmail.com">himrideg@gmail.com</a></div></details>
      </div>

      <div className="footerBottom"><p>© {new Date().getFullYear()} HimRideG. {t.rights}</p><div><a href="/privacy/">{t.bottomPrivacy}</a><a href="/terms/">{t.bottomTerms}</a><a href="/refund-cancellation/">{t.bottomRefund}</a><a href="/contact/">{t.bottomContact}</a></div></div>
    </footer>
  );
}

export default Footer;

/**
 * Terms of Service and Privacy Policy shown in the apps.
 *
 * PLACEHOLDER TEXT: these documents describe how the software processes data, but
 * they are not legal advice. Have them reviewed and replaced by counsel before
 * production use, then bump TERMS_VERSION / PRIVACY_VERSION so every user
 * accepts the new version.
 */
export type LegalDocKey = 'terms' | 'privacy';
export type LegalLang = 'en' | 'fr' | 'ar';

interface Doc {
  title: Record<LegalLang, string>;
  content: Record<LegalLang, string>;
}

export const LEGAL_DOCUMENTS: Record<LegalDocKey, Doc> = {
  terms: {
    title: {
      en: 'Terms of Service',
      fr: "Conditions d'utilisation",
      ar: 'شروط الاستخدام',
    },
    content: {
      en: [
        'Kallos Distri is an internal business tool provided by your employer for distribution work.',
        'Your account is personal: do not share your password. Every action you take (orders, payments, visits, stock movements) is recorded with your name and time for audit purposes.',
        'Record only accurate information. Payments and stock movements cannot be deleted; corrections are logged.',
        'Access may be suspended by the company at any time. Use of the tool is subject to your employment terms and company policies.',
      ].join('\n\n'),
      fr: [
        "Kallos Distri est un outil interne fourni par votre employeur pour l'activité de distribution.",
        "Votre compte est personnel : ne partagez pas votre mot de passe. Chaque action (commandes, paiements, visites, mouvements de stock) est enregistrée avec votre nom et l'heure à des fins d'audit.",
        "N'enregistrez que des informations exactes. Les paiements et mouvements de stock ne peuvent pas être supprimés ; les corrections sont journalisées.",
        "L'accès peut être suspendu par l'entreprise à tout moment. L'utilisation de l'outil est soumise à votre contrat de travail et aux règles de l'entreprise.",
      ].join('\n\n'),
      ar: [
        'كالوس ديستري أداة داخلية يوفرها صاحب العمل لنشاط التوزيع.',
        'حسابك شخصي: لا تشارك كلمة المرور. كل عملية تقوم بها (الطلبات، المدفوعات، الزيارات، حركات المخزون) تُسجَّل باسمك ووقتها لأغراض التدقيق.',
        'سجّل معلومات صحيحة فقط. لا يمكن حذف المدفوعات وحركات المخزون، ويتم تسجيل كل تصحيح.',
        'يمكن للشركة تعليق الوصول في أي وقت. يخضع استخدام الأداة لعقد العمل وسياسات الشركة.',
      ].join('\n\n'),
    },
  },
  privacy: {
    title: {
      en: 'Privacy Policy',
      fr: 'Politique de confidentialité',
      ar: 'سياسة الخصوصية',
    },
    content: {
      en: [
        'Data processed: your name, username, phone number, profile photo, and the business records you create (markets, visits, orders, payments, notes, photos).',
        'Location: location is shared ONLY when you switch on location sharing in the Android app. While it is on, a persistent notification is shown. Only your latest position is kept; it is deleted when you stop sharing or sign out. No location history is stored.',
        'Access: managers (CEO and Superviser) can see shared live locations and field activity. Financial data is visible to the CEO.',
        'Security: passwords are stored as one-way hashes; data travels over HTTPS. Ask your company administrator to access or correct your data.',
      ].join('\n\n'),
      fr: [
        'Données traitées : votre nom, identifiant, numéro de téléphone, photo de profil et les enregistrements professionnels que vous créez (marchés, visites, commandes, paiements, notes, photos).',
        "Localisation : la position est partagée UNIQUEMENT lorsque vous activez le partage dans l'application Android. Une notification permanente est alors affichée. Seule la dernière position est conservée ; elle est supprimée à l'arrêt du partage ou à la déconnexion. Aucun historique n'est stocké.",
        "Accès : les responsables (PDG et Superviseur) voient les positions partagées et l'activité terrain. Les données financières sont visibles par le PDG.",
        "Sécurité : les mots de passe sont stockés sous forme de hachage ; les données transitent en HTTPS. Adressez-vous à l'administrateur de l'entreprise pour consulter ou corriger vos données.",
      ].join('\n\n'),
      ar: [
        'البيانات المعالَجة: اسمك، اسم المستخدم، رقم الهاتف، صورة الملف الشخصي، والسجلات المهنية التي تنشئها (المحلات، الزيارات، الطلبات، المدفوعات، الملاحظات، الصور).',
        'الموقع: لا تتم مشاركة الموقع إلا عند تفعيلك لمشاركة الموقع في تطبيق أندرويد، ويظهر إشعار دائم طوال المشاركة. يُحتفظ بآخر موقع فقط ويُحذف عند إيقاف المشاركة أو تسجيل الخروج. لا يُخزَّن أي سجل للمواقع.',
        'الوصول: يمكن للمسؤولين (المدير العام والمشرف) رؤية المواقع المشاركة ونشاط الميدان. البيانات المالية متاحة للمدير العام.',
        'الأمان: تُخزَّن كلمات المرور بشكل مُشفَّر أحادي الاتجاه، وتنتقل البيانات عبر HTTPS. تواصل مع مسؤول الشركة للاطلاع على بياناتك أو تصحيحها.',
      ].join('\n\n'),
    },
  },
};

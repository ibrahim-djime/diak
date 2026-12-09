SOURCES = [

    {
        "id": "erasmus-mundus",
        "name": "Erasmus Mundus",
        "url": "https://www.eacea.ec.europa.eu/scholarships/erasmus-mundus-catalogue_en",
        "country": "Europe",
        "priority": 1,
    },

    {
        "id": "world-bank",
        "name": "Banque Mondiale",
        "url": "https://www.worldbank.org/en/programs/scholarships/jj-wbgsp",
        "country": "International",
        "priority": 1,
    },

    {
        "id": "turkiye-burslari",
        "name": "Turkiye Burslari",
        "url": "https://tbbs.turkiyeburslari.gov.tr",
        "country": "Turquie",
        "priority": 1,
        # Mesuré le 09/12/2026 : 965 caractères de texte, 0 lien exploitable.
        "requires_browser": True,
    },

    {
        "id": "vlir-uos",
        "name": "VLIR-UOS Belgique",
        "url": "https://www.vliruos.be/get-funded/study-scholarships",
        "country": "Belgique",
        "priority": 1,
    },

    {
        "id": "wascal",
        "name": "WASCAL",
        "url": "https://wascal.org/fr/changement-climatique/",
        "country": "Afrique",
        "priority": 1,
    },

    {
        "id": "innovative-medicine",
        "name": "Innovative Medicine",
        "url": "https://www.innovativemedicine.eu/imim",
        "country": "Europe",
        "priority": 1,
    },

    {
        "id": "plant-health",
        "name": "Plant Health",
        "url": "https://www.planthealth.upv.es/web/apply/application-procedure/",
        "country": "Espagne",
        "priority": 1,
    },

    {
        "id": "agrifood-master",
        "name": "Agrifood Master",
        "url": "https://agrifoodmaster.eu/index.html",
        "country": "Europe",
        "priority": 1,
    },

    {
        "id": "daad",
        "name": "DAAD Allemagne",
        "url": "https://www.daad.de/en/",
        "country": "Allemagne",
        "priority": 1,
    },

    {
        "id": "fulbright",
        "name": "Fulbright",
        "url": "https://foreign.fulbrightonline.org/",
        "country": "États-Unis",
        "priority": 1,
    },

    {
        "id": "humphrey",
        "name": "Humphrey Fellowship",
        "url": "https://www.humphreyfellowship.org/",
        "country": "États-Unis",
        "priority": 1,
    },

    {
        "id": "aauw",
        "name": "AAUW Fellowship",
        "url": "https://www.aauw.org/resources/programs/fellowships-grants/",
        "country": "États-Unis",
        "priority": 1,
    },

    {
        "id": "csc-china",
        "name": "CSC Chine",
        "url": "https://www.csc.edu.cn/",
        "country": "Chine",
        "priority": 1,
    },

    {
        "id": "mext",
        "name": "MEXT Japon",
        "url": "https://www.studyinjapan.go.jp/en/",
        "country": "Japon",
        "priority": 1,
    },

    {
        "id": "gks",
        "name": "GKS Corée",
        "url": "https://www.studyinkorea.go.kr/",
        "country": "Corée du Sud",
        "priority": 1,
    },

    {
        "id": "open-doors-russia",
        "name": "Open Doors Russie",
        "url": "https://od.globaluni.ru/",
        "country": "Russie",
        "priority": 1,
    },

    {
        "id": "eiffel",
        "name": "Eiffel Excellence",
        "url": "https://www.campusfrance.org/en/eiffel-scholarship-program-of-excellence",
        "country": "France",
        "priority": 1,
    },

    {
        "id": "ares",
        "name": "ARES Belgique",
        "url": "https://www.ares-ac.be/en/",
        "country": "Belgique",
        "priority": 1,
    },

    {
        "id": "orange-knowledge",
        "name": "Orange Knowledge",
        # URL officielle actuelle obtenue par redirection de l'ancienne adresse.
        "url": (
            "https://www.nuffic.nl/en/international/"
            "international-programmes/individual-scholarships-"
            "orange-knowledge-programme"
        ),
        "country": "Pays-Bas",
        "priority": 1,
        # Vérifié le 09/12/2026 : adresse officielle identifiée mais HTTP 403.
        "disabled": True,
        "disabled_reason": (
            "Adresse officielle identifiée par redirection, mais accès refusé "
            "(HTTP 403). Aucun contournement de protection tenté."
        ),
    },

    {
        "id": "swiss-excellence",
        "name": "Swiss Excellence",
        # Vérifié le 09/12/2026 : HTTP 200, titre "Swiss Government Excellence Scholarships 2027 – 2028".
        "url": "https://www.sbfi.admin.ch/en/swiss-government-excellence-scholarships",
        "country": "Suisse",
        "priority": 1,
    },

    {
        "id": "swedish-institute",
        "name": "Swedish Institute",
        "url": "https://si.se/en/apply/scholarships/",
        "country": "Suède",
        "priority": 1,
    },

    {
        "id": "chevening",
        "name": "Chevening UK",
        "url": "https://www.chevening.org/",
        "country": "Royaume-Uni",
        "priority": 1,
    },

    {
        "id": "commonwealth",
        "name": "Commonwealth",
        "url": "https://cscuk.fcdo.gov.uk/",
        "country": "Royaume-Uni",
        "priority": 1,
    },

    {
        "id": "gates-cambridge",
        "name": "Gates Cambridge",
        "url": "https://www.gatescambridge.org/",
        "country": "Royaume-Uni",
        "priority": 1,
    },

    {
        "id": "knight-hennessy",
        "name": "Knight-Hennessy",
        "url": "https://knight-hennessy.stanford.edu/",
        "country": "États-Unis",
        "priority": 1,
    },

    {
        "id": "rotary",
        "name": "Rotary Foundation",
        "url": "https://www.rotary.org/en/our-programs/scholarships",
        "country": "International",
        "priority": 1,
    },

    {
        "id": "isdb",
        "name": "IsDB Scholarships",
        "url": "https://www.isdb.org/scholarships",
        "country": "International",
        "priority": 1,
    },

    {
        "id": "african-union",
        "name": "African Union",
        "url": "https://au.int/en/scholarships",
        "country": "Afrique",
        "priority": 1,
        # Vérifié le 09/12/2026 : ancienne URL et variantes en 404, aucune
        # URL officielle de bourses trouvée sur le site de l'UA.
        "disabled": True,
        "disabled_reason": (
            "Aucune URL officielle valide trouvée (404 sur l'ancienne adresse "
            "et sur les variantes testées). Source désactivée, sans invention d'URL."
        ),
    },

]
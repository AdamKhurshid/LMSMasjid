import requests
import json

API_URL = "https://api.alquran.cloud/v1"

class resolvePages:
    
    def pagesToSurah(page_init, page_final):
        surahs = []
        for page in range(page_init, page_final + 1):

            response = requests.get(API_URL+ f"/page/{page}")
            data = response.json()

            for ayah in data["data"]["ayahs"]:
                
                if ayah["surah"]["number"] not in [s["surah"] for s in surahs]:
                    surahs.append({"surah": ayah["surah"]["number"], 
                                "ayah_init": ayah["numberInSurah"], 
                                "ayah_final": ayah["numberInSurah"]})
                else:
                    for surah in surahs:
                        if surah["surah"] == ayah["surah"]["number"]:
                            if ayah["numberInSurah"] > surah["ayah_final"]:
                                surah["ayah_final"] = ayah["numberInSurah"]
                

        return surahs
        
    
    def surahToPages(surah):
        # This is a placeholder implementation. You should replace it with the actual logic to convert surah to pages.
        # For example, if each surah corresponds to a specific range of pages, you can define that mapping here.
        # For demonstration purposes, let's assume each surah corresponds to 10 pages.
        return list(range((surah - 1) * 10 + 1, surah * 10 + 1))
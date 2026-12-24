# Live Server - PHP

**Jedno kliknięcie dzieli edytowany plik od właściwej strony w przeglądarce.** Do VS Code i XAMPP-a, na Windowsa i Linuksa.

[English version](README.md)

![Przycisk Go Live PHP obok Go Live na pasku VS Code](images/status-bar.png)

## Jaki problem rozwiązuje

Wtyczka powstała podczas ćwiczeń do egzaminu zawodowego **INF.03** (HTML, CSS, JavaScript, PHP i MySQL).
Takie ćwiczenia to dziesiątki małych projektów, każdy w osobnym folderze, a z XAMPP-em każdy zaczyna się tak samo: wejdź na `localhost`, przeklikaj się przez foldery, znajdź właściwą stronę i wciskaj F5 po każdej zmianie.

Tu tego nie ma. Klikasz **Go Live PHP** w dowolnym pliku projektu i strona się otwiera.
Wtyczka dobrze pasuje do ćwiczenia INF.03 i do każdego małego projektu PHP na XAMPP-ie.

## Co robi

- **Uruchamia XAMPP-a** (Apache i MySQL), jeśli nie działa.
- **Otwiera właściwą stronę z każdego pliku.** Z CSS lub JS otwiera stronę, która ten plik podlinkowuje, a nie listę folderów.
- **Odświeża stronę po zapisie.** Zmiany w CSS widać bez przeładowania.
- **Radzi sobie ze stronami szczegółów.** `film.php` potrzebuje `?id=3`, więc wtyczka otwiera ostatnio oglądany adres albo stronę, która do niego linkuje.
- **Wyłącza się jednym kliknięciem, jak Live Server.** Gdy działa, przycisk pokazuje port. Kliknij go, żeby wyłączyć podgląd razem z XAMPP-em.
- **Działa w każdym folderze,** nie tylko w `htdocs`.
- **Nic po sobie nie zostawia.** Nie tworzy plików, folderów ani linków.

## Instalacja

Potrzebujesz [VS Code](https://code.visualstudio.com/) i [XAMPP-a](https://www.apachefriends.org/). Wtyczka była testowana z XAMPP-em 8.2.

1. Pobierz plik dla swojego systemu z zakładki [Releases](https://github.com/BlazejChr/live-server-php/releases):
   - Windows: `live-server-php-win32-x64.vsix`
   - Linux: `live-server-php-linux-x64.vsix`
2. W VS Code otwórz **Extensions**, kliknij **...** i wybierz **Install from VSIX...**

Potem otwórz plik z projektu i kliknij **Go Live PHP** na dolnym pasku albo kliknij plik prawym przyciskiem i wybierz **Open with Live Server - PHP**.
Przycisk zmieni się w **PHP Port : 5580**, a kliknięcie go wyłączy podgląd i XAMPP-a. Inną stronę otworzysz w tym czasie z menu pod prawym przyciskiem.
Jeśli XAMPP-a nie uda się wyłączyć, np. przez złe hasło, podgląd działa dalej i można kliknąć jeszcze raz.

| | Windows | Linux |
|---|---|---|
| Jak startuje XAMPP | W tle, tak jak z panelu XAMPP-a | W terminalu, bo `sudo` pyta o hasło |
| Co jest uruchamiane | `httpd.exe` i `mysqld.exe` | `lampp startapache` i `lampp startmysql` |
| Jak wyłącza się XAMPP | Apache i MySQL dostają prośbę o zakończenie, więc baza zamyka się poprawnie | `lampp stopapache` i `lampp stopmysql` w tym samym terminalu |

### Ustawienia

| Ustawienie | Domyślnie | Znaczenie |
|---|---|---|
| `liveServerPhp.xamppPath` | `C:\xampp` albo `/opt/lampp` | Folder XAMPP-a |
| `liveServerPhp.apachePort` | `80` | Port Apache |
| `liveServerPhp.mysqlPort` | `3306` | Port MySQL |

## Jak to działa

```
przeglądarka  →  localhost:5580       →  Apache lub serwer PHP  →  MySQL
                 dodaje odświeżanie      wykonuje Twoje PHP
```

1. XAMPP sam nie umie odświeżać strony, więc wtyczka stawia przed nim małego pośrednika. Dokleja on krótki skrypt do każdej strony w drodze do przeglądarki. Twoje pliki się nie zmieniają.
2. Skrypt utrzymuje połączenie WebSocket. Gdy zapisujesz plik, wtyczka wysyła wiadomość i strona się odświeża.
3. Projekty z `htdocs` obsługuje Apache. Każdy inny folder obsługuje PHP z XAMPP-a, więc niczego nie trzeba kopiować ani linkować.

Pośrednik działa tylko na Twoim komputerze. Kod PHP nie musi nic wiedzieć o porcie 5580: `mysqli_connect('localhost', ...)` działa jak zwykle.

**Warto wiedzieć:** wynik formularza wysłanego przez `POST` nie przeładowuje się sam, bo formularz wysłałby się drugi raz i w bazie mógłby się pojawić ten sam wpis dwa razy.

**Zamknięcie VS Code** wyłącza tylko podgląd. XAMPP działa, dopóki nie wyłączysz go przyciskiem, z panelu XAMPP-a (Windows) albo przez `sudo /opt/lampp/lampp stop` (Linux).

**Jeśli port 80 zajmuje inny program** (na Windowsie często IIS), wtyczka powie, który to, zamiast otwierać złą stronę. Wyłącz ten program albo zmień port Apache w XAMPP-ie i w ustawieniach.

## Jak zbudowałem to z AI

Kod napisał agent AI, Claude Code. Wolę pokazać, jak z nim pracowałem, niż to ukrywać, bo dobry wynik wymagał czegoś więcej niż jednego polecenia.

| Moja część | Część agenta |
|---|---|
| Problem, zakres i wymagania | Kod i testy |
| Decyzje, jak wtyczka ma się zachowywać | Sprawdzanie informacji i możliwości techniczne |
| Używanie kolejnych wersji i odsyłanie ich z poprawkami | Poprawki i sprawdzanie |
| Decyzja o publikacji, po review | Szkice dokumentacji |

Jak to wyglądało w tym projekcie:

- **Najpierw plan, potem kod.** Na początku poprosiłem o sam plan. Po przeczytaniu odłożyłem tamten pomysł i poprosiłem o coś mniejszego, zanim powstał jakikolwiek kod.
- **Wąski cel.** Pierwsza wersja miała robić dwie rzeczy: uruchomić XAMPP-a i otworzyć stronę. Cała reszta wyszła z używania.
- **Krótkie pętle poprawek.** Sprawdzałem każdą wersję i odsyłałem konkretne uwagi: przycisk jest w złym miejscu, ma działać z każdego pliku i folderu, ma działać płynnie, wyłączenie ma zatrzymać też XAMPP-a.
- **Jasne granice.** Wymagałem, żeby wtyczka nic nie zostawiała w systemie. Wcześniejsza wersja linkowała foldery projektów do `htdocs`, obecna już tego nie robi.
- **Rozumiem, co publikuję.** Pytałem, czemu strona ma inny port, czy formularze dalej działają, jak PHP łączy się z MySQL i na jakiej zasadzie działa całość. Odpowiedzi są w sekcji „Jak to działa”.
- **Dowody zamiast obietnic.** Mój agent jest ustawiony tak, że najpierw pisze test, który nie przechodzi, a dopiero potem kod. Gotowa wtyczka była też uruchamiana w osobnych oknach VS Code z prawdziwą przeglądarką. Wyszły w ten sposób prawdziwe błędy, np. zepsute adresy folderów ze znakiem `#` w nazwie.
- **Pomiar zamiast zgadywania.** Przed wydaniem poprosiłem o przeprowadzenie wszystkich testów, także na czystych komputerach z prawdziwym XAMPP-em. Na Windowsie MySQL czasem się nie uruchamiał. Pierwsze wyjaśnienie agenta okazało się błędne, gdy zostało zmierzone. Stary sposób uruchamiania MySQL zadziałał 66 razy na 90, obecny 120 razy na 120.
- **Sprawdzenie, co już istnieje.** Przed publikacją zapytałem o podobne projekty. Są wymienione niżej.
- **Prywatne oddzielone od publicznego.** Moja własna wersja korzysta z osobistego aliasu w terminalu. W tym repozytorium zastąpiły go standardowe komendy XAMPP-a i ustawienia.
- **Review przed publikacją.** Nic nie trafiło na GitHuba, dopóki nie dostałem gotowego repozytorium do sprawdzenia.

## Dla programistów

Nie trzeba instalować żadnych zależności. Potrzebny jest Node.js 22 lub nowszy.

```bash
npm test          # testy
npm run package   # buduje oba pliki VSIX w dist/ (wymaga bash i zip)
```

| Plik | Rola |
|---|---|
| [`src/extension.js`](src/extension.js) | Przycisk, komunikaty i ustawienia w VS Code |
| [`src/xampp.js`](src/xampp.js) | Znajduje stronę, jej adres i serwer PHP dla niej |
| [`src/live.js`](src/live.js) | Pośrednik i odświeżanie |
| [`src/platform/`](src/platform) | Jedyny kod, który różni się między Windowsem a Linuksem |

Testy uruchamiają się na Windowsie i Linuksie po każdym pushu. [Osobny test](.github/workflows/xampp.yml) instaluje gotowe paczki w VS Code na czystym Windowsie i Linuksie z prawdziwym XAMPP-em. Wtyczka musi sama uruchomić XAMPP-a, otworzyć stronę, która czyta dane z MySQL, odświeżyć ją w przeglądarce po zmianie, a potem trzy razy wyłączyć wszystko i włączyć ponownie.

## Podobne projekty

- [PHP XAMPP Runner](https://marketplace.visualstudio.com/items?itemName=DaryoushAlipourtirotir.php-xampp-runner): dużo większy zestaw narzędzi do XAMPP-a w VS Code
- [Five Server](https://github.com/yandeu/five-server-vscode): następca Live Servera z częściową obsługą PHP
- [Browsersync](https://github.com/BrowserSync/browser-sync): narzędzie z terminala, które też działa jako pośrednik
- [Live Server Web Extension](https://github.com/ritwickdey/live-server-web-extension): dodatek do przeglądarki, który łączy Live Servera ze stronami PHP

Projekt nie jest powiązany z XAMPP-em ani Live Serverem.

## Licencja

[MIT](LICENSE)

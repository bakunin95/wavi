# Architecture

8 files, 11 file-to-file edges. Detail: medium — what each file is or does, plus its functions and properties (8 per section).

## (root)

### [a.html](https://github.com/bakunin95/wavi/blob/feature/architecture-readable-and-md/es5/example/website_example/a.html)

navigation b.html — internal page

**properties:**

- link : link = css/a.css

### [b.html](https://github.com/bakunin95/wavi/blob/feature/architecture-readable-and-md/es5/example/website_example/b.html)

navigation c.html — internal page

**properties:**

- link : link = css/main.css

### [c.html](https://github.com/bakunin95/wavi/blob/feature/architecture-readable-and-md/es5/example/website_example/c.html)

HTML

**properties:**

- link : link = css/a.css

## css

### [css/a.css](https://github.com/bakunin95/wavi/blob/feature/architecture-readable-and-md/es5/example/website_example/css/a.css)

CSS

**properties:**

- font-size = 12px

### [css/main.css](https://github.com/bakunin95/wavi/blob/feature/architecture-readable-and-md/es5/example/website_example/css/main.css)

CSS

**properties:**

- background-color = #ccc

## js

### [js/s.js](https://github.com/bakunin95/wavi/blob/feature/architecture-readable-and-md/es5/example/website_example/js/s.js)

dialog alert — This is bar.js

**functions:**

- barFunc()
- barFuncB()

**properties:**

- a
- b

### [js/s1.js](https://github.com/bakunin95/wavi/blob/feature/architecture-readable-and-md/es5/example/website_example/js/s1.js)

JavaScript

### [js/sClass.js](https://github.com/bakunin95/wavi/blob/feature/architecture-readable-and-md/es5/example/website_example/js/sClass.js)

dialog alert — This is foo.js

**functions:**

- fooFuncA()
- fooFuncB()

**properties:**

- c
- d
- varA = a
- varB = b

## Edges

- a.html links to b.html
- a.html links to c.html
- a.html loads stylesheet css/a.css
- a.html loads script js/s1.js
- b.html links to c.html
- b.html loads stylesheet css/main.css
- b.html loads script js/s.js
- c.html loads stylesheet css/a.css
- c.html loads script js/sClass.js
- c.html loads script js/s.js
- css/main.css styles b.html

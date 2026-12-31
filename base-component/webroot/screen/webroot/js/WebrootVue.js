/* This software is in the public domain under CC0 1.0 Universal plus a Grant of Patent License. */

/* TODO:
 - add fully client rendered version of form-list when it has data prep embedded
   - add form-list.rest-entity, rest-service (or just rest-call?), and maybe service-call/actions/etc
   - now enabled with form-list.@server-static=vuet
   - pagination
     - implement dynamic pagination header based on response headers
     - handle search parameters in some way other than $root.currentParameters so that page loads are not triggered on paginate
   - for display implement client side formatting based on display.@format; defaults for date/time, numbers, etc

 - authorization in separate requests issue
   - implied screen authz (user has authz for child screen for not parent, so implied for parent); see moqui-runtime issue #71
   - inherited REST authz (REST services used in screen and user has authz for screen)
 - client side localization using $root.locale string
   - some sort of moqui.l10n object with entries for each locale, then entries for each string
   - get translations on the fly from the server and cache locally?

 - going to minimal path causes menu reload; avoid? better to cache menus and do partial requests...

 - use vue-aware widgets or add vue component wrappers for scripts and widgets
 - remove as many inline m-script elements as possible...

 - anchor (a) only used for link if UrlInstance.isScreenUrl() is false which looks only at default-response for url-type=plain or
   type=none; if a transition has conditional or error responses of different types it won't response properly
   - consider changing loadComponent to pass a header telling ScreenRenderImpl that it is for a component
   - in ScreenRenderImpl if we are sending back content handle some other way...
   - in SRI if redirecting to screen send JSON obj with screenUrl or for non-screen redirectUrl


 - big new feature for client rendered screens
   - on the server render to a Vue component object in JS file following pattern of MyAccountNav.js with define(), allow separate .vuet file
   - make these completely static, not dependent on any inline data, so they can be cached
   - separate request(s) to get data to populate
 - screen structure (Vue specific...)
   - use existing XML Screen with a new client-template and other elements?
   - screen should have extension .js.xml so existing code finds things like FindExample.js for FindExample.js.xml
   - allow separate screen or static file with .vuet extension for template string
   - client-template element with vue template (ie pseudo html with JS expressions)
   - client-template would still be simplified using Moqui library of Vue components
   - other elements for vue properties like data, methods, mounted/etc lifecycle, computed, watch, etc
   - can these be compatible with other tools like Angular2, React, etc or need something higher level?
 - screen structure for any client library (Angular2, React, etc) possible?
   - goal would be to use FTL macros to transform more detailed XML into library specific output
 */

moqui.urlExtensions = { js:'js', vue:'vue', vuet:'vuet' }

// simple stub for define if it doesn't exist (ie no require.js, etc); mimic pattern of require.js define()
if (!window.define) window.define = function(name, deps, callback) {
    if (!moqui.isString(name)) { callback = deps; deps = name; name = null; }
    if (!moqui.isArray(deps)) { callback = deps; deps = null; }
    if (moqui.isFunction(callback)) { return callback(); } else { return callback }
};
Vue.filter('decodeHtml', moqui.htmlDecode);
Vue.filter('format', moqui.format);

/* ========== notify and error handling ========== */
/* sssonline (#1340, app-wide growls): every growl shows top-center just under the header, where it covers no box-header
   or toolbar button, with a close x; success closes after 1 second, info after 5, errors stay until closed (DESIGN.md
   "Errors persist until dismissed"). Hovering a growl pauses its countdown. The offset is read at each growl, so it
   follows the header when its breadcrumb row wraps and it grows. MoquiLib.NotifySettings (server-pushed notifications)
   uses the same placement and template. */
moqui.notifyOffset = function() {
    var nav = document.querySelector('#top .navbar-fixed-top') || document.querySelector('.navbar-fixed-top');
    var bottom = nav ? nav.getBoundingClientRect().bottom : 51;
    return { x:0, y:Math.max(0, Math.round(bottom)) + 8 };
};
moqui.notifyTemplate = '<div data-notify="container" class="notify-container col-xs-11 col-sm-4 alert alert-{0}" role="alert">' +
    '<button type="button" aria-label="Close" class="close" data-notify="dismiss">&times;</button>' +
    '<span data-notify="icon"></span> <span data-notify="title">{1}</span> <span data-notify="message">{2}</span>' +
    '<a href="{3}" target="{4}" data-notify="url"></a></div>';
moqui.makeNotifyOpts = function(type, delay) {
    var opts = { delay:delay, timer:250, placement:{from:'top',align:'center'}, z_index:1100, type:type, allow_dismiss:true,
        mouse_over:'pause', template:moqui.notifyTemplate, animate:{ enter:'animated fadeInDown', exit:'' } }; // no animate on exit
    Object.defineProperty(opts, 'offset', { enumerable:true, get:function() { return moqui.notifyOffset(); } });
    return opts;
};
moqui.notifyOpts = moqui.makeNotifyOpts('success', 1000);
moqui.notifyOptsInfo = moqui.makeNotifyOpts('info', 5000);
moqui.notifyOptsError = moqui.makeNotifyOpts('danger', 0);
/* the options for a message the server sent with its own type: success and danger follow their own timing */
moqui.notifyOptsForType = function(msgType) {
    if (msgType === 'success') return moqui.notifyOpts;
    if (msgType === 'danger') return moqui.notifyOptsError;
    return $.extend({}, moqui.notifyOptsInfo, { type:msgType });
};
moqui.notifyMessages = function(messages, errors, validationErrors) {
    var notified = false;
    if (messages) {
        if (moqui.isArray(messages)) {
            for (var mi=0; mi < messages.length; mi++) {
                var messageItem = messages[mi];
                if (moqui.isPlainObject(messageItem)) {
                    var msgType = messageItem.type; if (!msgType || !msgType.length) msgType = 'info';
                    $.notify(new moqui.NotifyOptions(messageItem.message, null, msgType, null), moqui.notifyOptsForType(msgType));
                    moqui.webrootVue.addNotify(messageItem.message, msgType);
                } else {
                    $.notify(new moqui.NotifyOptions(messageItem, null, 'info', null), moqui.notifyOptsInfo);
                    moqui.webrootVue.addNotify(messageItem, 'info');
                }
                notified = true;
            }
        } else {
            $.notify(new moqui.NotifyOptions(messages, null, 'info', null), moqui.notifyOptsInfo);
            moqui.webrootVue.addNotify(messages, 'info');
            notified = true;
        }
    }
    if (errors) {
        if (moqui.isArray(errors)) {
            for (var ei=0; ei < errors.length; ei++) {
                $.notify(new moqui.NotifyOptions(errors[ei], null, 'info', null), moqui.notifyOptsError);
                moqui.webrootVue.addNotify(errors[ei], 'danger');
                notified = true;
            }
        } else {
            $.notify(new moqui.NotifyOptions(errors, null, 'info', null), moqui.notifyOptsError);
            moqui.webrootVue.addNotify(errors, 'danger');
            notified = true;
        }
    }
    if (validationErrors) {
        if (moqui.isArray(validationErrors)) {
            for (var vei=0; vei < validationErrors.length; vei++) { moqui.notifyValidationError(validationErrors[vei]); notified = true; }
        } else { moqui.notifyValidationError(validationErrors); notified = true; }
    }
    return notified;
};
moqui.notifyValidationError = function(valError) {
    var message = valError;
    if (moqui.isPlainObject(valError)) {
        message = valError.message;
        if (valError.fieldPretty && valError.fieldPretty.length) message = message + " (for field " + valError.fieldPretty + ")";
    }
    $.notify(new moqui.NotifyOptions(message, null, 'info', null), moqui.notifyOptsError);
    moqui.webrootVue.addNotify(message, 'danger');

};
moqui.handleAjaxError = function(jqXHR, textStatus, errorThrown) {
    var resp = jqXHR.responseText;
    var respObj;
    try { respObj = JSON.parse(resp); } catch (e) { /* ignore error, don't always expect it to be JSON */ }
    console.warn('ajax ' + textStatus + ' (' + jqXHR.status + '), message ' + errorThrown /*+ '; response: ' + resp*/);
    // console.error('respObj: ' + JSON.stringify(respObj));
    var notified = false;
    if (jqXHR.status === 401) {
        notified = moqui.notifyMessages(null, "No user authenticated");
    } else {
        if (respObj && moqui.isPlainObject(respObj)) {
            notified = moqui.notifyMessages(respObj.messageInfos, respObj.errors, respObj.validationErrors);
        } else if (resp && moqui.isString(resp) && resp.length) {
            notified = moqui.notifyMessages(resp);
        }
    }

    // reload on 401 (Unauthorized) so server can remember current URL and redirect to login screen
    if (jqXHR.status === 401) {
        if (moqui.webrootVue) { window.location.href = moqui.webrootVue.currentLinkUrl; } else { window.location.reload(true); }
    } else if (jqXHR.status === 0) {
        if (errorThrown.indexOf('abort') < 0) {
            var msg = 'Could not connect to server';
            $.notify(new moqui.NotifyOptions(msg, null, 'danger', null), moqui.notifyOptsError);
            moqui.webrootVue.addNotify(msg, 'danger');
        }
    } else if (!notified) {
        var errMsg = 'Error: ' + errorThrown + ' (' + textStatus + ')';
        $.notify(new moqui.NotifyOptions(errMsg, null, 'danger', null), moqui.notifyOptsError);
        moqui.webrootVue.addNotify(errMsg, 'danger');
    }
};

/* ========== component loading methods ========== */
moqui.componentCache = new moqui.LruMap(50);

moqui.handleLoadError = function (jqXHR, textStatus, errorThrown) {
    if (textStatus === 'abort') {
        console.warn('load aborted: ' + textStatus + ' (' + jqXHR.status + '), message ' + errorThrown);
        return;
    }
    moqui.webrootVue.loading = 0;
    moqui.handleAjaxError(jqXHR, textStatus, errorThrown);
};
/* text-line submit-on-blur (xml-form-3.xsd, card #963): remember the value on focus and submit the input's owning
   form on blur only when the value changed. The owning form is resolved through the input's form association
   (input.form honors the form="" attribute form-list rows use), and the submit is a synthetic cancelable 'submit'
   event so the m-form component's @submit.prevent="submitForm" handler runs exactly as a button click would. */
moqui.submitOnBlurFocus = function(inputEl) { inputEl.setAttribute('data-blur-prev', inputEl.value); };
moqui.submitOnBlur = function(inputEl) {
    if (inputEl.value === inputEl.getAttribute('data-blur-prev')) return;
    inputEl.setAttribute('data-blur-prev', inputEl.value);
    var formEl = inputEl.form || $(inputEl).closest('form')[0];
    if (!formEl) { console.warn('submit-on-blur: no owning form for input ' + inputEl.name); return; }
    formEl.dispatchEvent(new Event('submit', { bubbles:true, cancelable:true }));
};
// NOTE: this may eventually split to change the activeSubscreens only on currentPathList change (for screens that support it)
//     and if ever needed some sort of data refresh if currentParameters changes
moqui.loadComponent = function(urlInfo, callback, divId) {
    var jsExt = moqui.urlExtensions.js, vueExt = moqui.urlExtensions.vue, vuetExt = moqui.urlExtensions.vuet;

    // #1519: a 404 puts a message where the page or popup would be; with only the notice, the spinner turned forever.
    // callback goes first: it counts root.loading down, and handleLoadError then sets it to 0
    var loadError = function(jqXHR, textStatus, errorThrown) {
        if (textStatus !== 'abort' && jqXHR.status === 404) callback(moqui.loadNotFound(jqXHR));
        moqui.handleLoadError(jqXHR, textStatus, errorThrown);
    };

    var path, extraPath, search, bodyParameters, renderModes;
    if (typeof urlInfo === 'string') {
        var questIdx = urlInfo.indexOf('?');
        if (questIdx > 0) { path = urlInfo.slice(0, questIdx); search = urlInfo.slice(questIdx+1); }
        else { path = urlInfo; }
    } else {
        path = urlInfo.path; extraPath = urlInfo.extraPath; search = urlInfo.search;
        bodyParameters = urlInfo.bodyParameters; renderModes = urlInfo.renderModes;
    }

    /* CACHE DISABLED: issue with more recent Vue JS where cached components don't re-render when assigned so screens don't load
     * to reproduce: make a screen like a dashboad slow loading with a Thread.sleep(5000), from another screen select it
     * in the menu and before it loads click on a link for another screen, won't load and gets into a bad state where
     * nothing in the same path will load, need to somehow force it to re-render;
     * note that vm.$forceUpdate() in subscreens-active component before return false did not work
    // check cache
    // console.info('component lru ' + JSON.stringify(moqui.componentCache.lruList));
    var cachedComp = moqui.componentCache.get(path);
    if (cachedComp) {
        console.info('found cached component for path ' + path + ': ' + JSON.stringify(cachedComp));
        callback(cachedComp);
        return;
    }
    */

    // prep url
    var url = path;

    // does the screen support vue? use http-vue-loader
    if (urlInfo.renderModes && urlInfo.renderModes.indexOf(vueExt) >= 0) url += ('.' + vueExt);
    if (url.slice(-vueExt.length) === vueExt) {
        console.info("loadComponent vue " + url + (divId ? " id " + divId : ''));
        var vueAjaxSettings = { type:"GET", url:url, error:loadError, success: function(resp, status, jqXHR) {
                if (jqXHR.status === 205) {
                    var redirectTo = jqXHR.getResponseHeader("X-Redirect-To")
                    moqui.webrootVue.setUrl(redirectTo);
                    return;
                }
                // console.info(resp);
                if (!resp) { callback(moqui.NotFound); }
                var cacheControl = jqXHR.getResponseHeader("Cache-Control");
                var isServerStatic = (cacheControl && cacheControl.indexOf("max-age") >= 0);
                if (moqui.isString(resp) && resp.length > 0) {
                    var vueCompObj = httpVueLoader.parse(resp, url.substr(0, url.lastIndexOf('/')+1));
                    if (isServerStatic) { moqui.componentCache.put(path, vueCompObj); }
                    callback(vueCompObj);
                } else { callback(moqui.NotFound); }
            }};
        if (bodyParameters && !$.isEmptyObject(bodyParameters)) { vueAjaxSettings.type = "POST"; vueAjaxSettings.data = bodyParameters; }
        return $.ajax(vueAjaxSettings);
    }

    // look for JavaScript
    var isJsPath = (path.slice(-jsExt.length) === jsExt);
    if (!isJsPath && urlInfo.renderModes && urlInfo.renderModes.indexOf(jsExt) >= 0) {
        // screen supports js explicitly so do that
        url += ('.' + jsExt);
        isJsPath = true;
    }
    if (!isJsPath) url += ('.' + vuetExt);
    if (extraPath && extraPath.length > 0) url += ('/' + extraPath);
    if (search && search.length > 0) url += ('?' + search);

    console.info("loadComponent " + url + (divId ? " id " + divId : ''));
    var ajaxSettings = { type:"GET", url:url, error:loadError, success: function(resp, status, jqXHR) {
        if (jqXHR.status === 205) {
            var redirectTo = jqXHR.getResponseHeader("X-Redirect-To")
            moqui.webrootVue.setUrl(redirectTo);
            return;
        }
        // console.info(resp);
        if (!resp) { callback(moqui.NotFound); }
        var isServerStatic = (jqXHR.getResponseHeader("Cache-Control").indexOf("max-age") >= 0);
        if (moqui.isString(resp) && resp.length > 0) {
            if (isJsPath || resp.slice(0,7) === 'define(') {
                console.info("loaded JS from " + url + (divId ? " id " + divId : ""));
                var jsCompObj = eval(resp);
                if (jsCompObj.template) {
                    if (isServerStatic) { moqui.componentCache.put(path, jsCompObj); }
                    callback(jsCompObj);
                } else {
                    var htmlUrl = (path.slice(-jsExt.length) === jsExt ? path.slice(0, -jsExt.length) : path) + '.' + vuetExt;
                    $.ajax({ type:"GET", url:htmlUrl, error:loadError, success: function (htmlText) {
                        jsCompObj.template = htmlText;
                        if (isServerStatic) { moqui.componentCache.put(path, jsCompObj); }
                        callback(jsCompObj);
                    }});
                }
            } else {
                var templateText = resp.replace(/<script/g, '<m-script').replace(/<\/script>/g, '</m-script>').replace(/<link/g, '<m-stylesheet');
                console.info("loaded HTML template from " + url + (divId ? " id " + divId : "") /*+ ": " + templateText*/);
                // using this fixes encoded values in attributes and such that Vue does not decode (but is decoded in plain HTML),
                //     but causes many other problems as all needed encoding is lost too: moqui.decodeHtml(templateText)
                var compObj = { template: '<div' + (divId && divId.length > 0 ? ' id="' + divId + '"' : '') + '>' + templateText + '</div>' };
                if (isServerStatic) { moqui.componentCache.put(path, compObj); }
                callback(compObj);
            }
        } else if (moqui.isPlainObject(resp)) {
            if (resp.screenUrl && resp.screenUrl.length) { moqui.webrootVue.setUrl(resp.screenUrl); }
            else if (resp.redirectUrl && resp.redirectUrl.length) { window.location.replace(resp.redirectUrl); }
        } else { callback(moqui.NotFound); }
    }};
    if (bodyParameters && !$.isEmptyObject(bodyParameters)) { ajaxSettings.type = "POST"; ajaxSettings.data = bodyParameters; }
    return $.ajax(ajaxSettings);
};

/* ========== placeholder components ========== */
moqui.NotFound = Vue.extend({ template: '<div id="current-page-root"><h4>Screen not found at {{this.$root.currentPath}}</h4></div>' });
moqui.EmptyComponent = Vue.extend({ template: '<div id="current-page-root"><div class="spinner"><div>&nbsp;</div></div></div>' });

/* What a page or popup shows when its load answers 404: the server's own message when it sent a plain one (a record that
   wasn't found), else a general one. A new object each time because dynamic-dialog sets mounted on what it loads. */
moqui.loadNotFound = function(jqXHR) {
    var isPlain = (jqXHR.getResponseHeader('Content-Type') || '').indexOf('text/plain') === 0;
    var message = (isPlain && jqXHR.responseText) || 'This page was not found.';
    return { isNotFound:true, template: '<div><h4>{{message}}</h4></div>', data: function() { return { message:message } } };
};

/* ========== inline components ========== */
Vue.component('m-link', {
    props: { href:{type:String,required:true}, loadId:String, confirmation:String },
    template: '<a :href="linkHref" @click.prevent="go"><slot></slot></a>',
    methods: { go: function(event) {
        if (event.button !== 0) { return; }
        if (this.confirmation && this.confirmation.length) { if (!window.confirm(this.confirmation)) { return; } }
        if (this.loadId && this.loadId.length > 0) {
            this.$root.loadContainer(this.loadId, this.href);
        } else {
            if (event.ctrlKey || event.metaKey) {
                window.open(this.linkHref, "_blank");
            } else {
                this.$root.setUrl(this.linkHref);
            }
        }
    }},
    computed: { linkHref: function () { return this.$root.getLinkPath(this.href); } }
});
Vue.component('m-script', {
    props: { src:String, type:{type:String,'default':'text/javascript'} },
    template: '<div :type="type" style="display:none;"><slot></slot></div>',
    created: function() { if (this.src && this.src.length > 0) { moqui.loadScript(this.src); } },
    mounted: function() {
        var innerText = this.$el.innerText;
        if (innerText && innerText.trim().length > 0) {
            // console.info('running: ' + innerText);
            moqui.retryInlineScript(innerText, 1);
            /* these don't work on initial load (with script elements that have @src followed by inline script)
            // eval(innerText);
            var parent = this.$el.parentElement; var s = document.createElement('script');
            s.appendChild(document.createTextNode(this.$el.innerText)); parent.appendChild(s);
            */
        }
        // maybe better not to, nice to see in dom: $(this.$el).remove();
    }
});
Vue.component('m-stylesheet', {
    props: { href:{type:String,required:true}, rel:{type:String,'default':'stylesheet'}, type:{type:String,'default':'text/css'} },
    template: '<div :type="type" style="display:none;"></div>',
    created: function() { moqui.loadStylesheet(this.href, this.rel, this.type); }
});
/* ========== layout components ========== */
Vue.component('container-box', {
    props: { type:{type:String,'default':'default'}, title:String, initialOpen:{type:Boolean,'default':true} },
    data: function() { return { isBodyOpen:this.initialOpen }},
    template:
    '<div :class="\'panel panel-\' + type">' +
        '<div class="panel-heading" @click.self="toggleBody">' +
            '<h5 v-if="title && title.length" @click="toggleBody">' +
                '<i :class="[isBodyOpen?\'fa fa-chevron-down\':\'fa fa-chevron-right\']"/> ' +
                '{{title}}</h5>' +
            '<slot name="header"></slot>' +
            '<div class="panel-toolbar"><slot name="toolbar"></slot></div></div>' +
        '<div class="panel-collapse collapse" :class="{in:isBodyOpen}"><slot></slot></div>' +
    '</div>',
    methods: { toggleBody: function() { this.isBodyOpen = !this.isBodyOpen; } }
});
Vue.component('box-body', {
    props: { height:String },
    data: function() { return this.height ? { dialogStyle:{'max-height':this.height+'px', 'overflow-y':'auto'}} : {dialogStyle:{}}},
    template: '<div class="panel-body" :style="dialogStyle"><slot></slot></div>'
});
Vue.component('container-dialog', {
    props: { id:{type:String,required:true}, title:String, width:{type:String,'default':'760'}, openDialog:{type:Boolean,'default':false} },
    data: function() {
        // $(window).width() can read 0 when the component is created during a detached/hidden render
        // pass; without the fallback every dialog created then gets width:0px and renders as a sliver
        var viewportWidth = $(window).width() || window.innerWidth || 9999;
        return { isHidden:true, dialogStyle:{width:(parseInt(this.width) < viewportWidth ? this.width : viewportWidth) + 'px'}}},
    template:
    '<div :id="id" class="modal dynamic-dialog" aria-hidden="true" style="display:none;" tabindex="-1">' +
        '<div class="modal-dialog" :style="dialogStyle"><div class="modal-content">' +
            '<div class="modal-header"><button type="button" class="close" data-dismiss="modal" aria-label="Close"><span aria-hidden="true">&times;</span></button>' +
                '<h4 class="modal-title">{{title}}</h4></div>' +
            '<div class="modal-body"><slot></slot></div>' +
        '</div></div>' +
    '</div>',
    methods: { hide: function() { $(this.$el).modal('hide'); } },
    mounted: function() {
        var jqEl = $(this.$el); var vm = this;
        jqEl.on("hidden.bs.modal", function() { vm.isHidden = true; $('body > div.tooltip').remove(); });
        jqEl.on("shown.bs.modal", function() {
            vm.isHidden = false;

            // Initialize Select2 dropdowns
            // SSS #1366: re-init keeps a drop-down's own options (its depends-empty-text language) from sssResetOpts
            jqEl.find(":not(.noResetSelect2)>select:not(.noResetSelect2)").each(function() { $(this).select2($(this).data('sssResetOpts') || {}); });

            // missing tooltips onto the visible select2 containers
            jqEl.find('select[data-title]').each(function() {
                var $select = $(this);
                var titleText = $select.attr('data-title');
                var id = $select.attr('id');
                if (id && titleText) {
                    // Find the select2 container
                    var $select2Container = $('#select2-' + id + '-container').closest('.select2-container');
                    if ($select2Container.length) {
                        $select2Container.attr('title', titleText);
                        $select2Container.attr('data-original-title', titleText);
                        $select2Container.tooltip({ trigger: 'hover', container: 'body' }).on('click', function(){ $(this).tooltip('hide'); });
                        // card #1099 (was #1037's title strip here): select2.js no longer writes a native title of the
                        // selected value on any drop-down, so there is nothing left to strip. data-title is only set
                        // when the field's help stays on the drop-down (no label/header, or tooltip-on-header="false").
                    }
                }
            });

            // Focus logic
            var defFocus = jqEl.find(".default-focus");
            if (defFocus.length) { defFocus.focus(); } else { jqEl.find("form :input:visible:not([type='submit']):first").focus(); }
        });
        if (this.openDialog) { jqEl.modal('show'); }
    }
});
Vue.component('dynamic-container', {
    props: { id:{type:String,required:true}, url:{type:String} },
    data: function() { return { curComponent:moqui.EmptyComponent, curUrl:"" } },
    template: '<component :is="curComponent"></component>',
    methods: { reload: function() { var saveUrl = this.curUrl; this.curUrl = ""; var vm = this; setTimeout(function() { vm.curUrl = saveUrl; }, 20); },
        load: function(url) { if (this.curUrl === url) { this.reload(); } else { this.curUrl = url; } }},
    watch: { curUrl: function(newUrl) {
        if (!newUrl || newUrl.length === 0) { this.curComponent = moqui.EmptyComponent; return; }
        var vm = this; moqui.loadComponent(newUrl, function(comp) { vm.curComponent = comp; }, this.id);
    }},
    mounted: function() { this.$root.addContainer(this.id, this); this.curUrl = this.url; }
});
Vue.component('dynamic-dialog', {
    props: { id:{type:String,required:true}, url:{type:String,required:true}, title:String, width:{type:String,'default':'760'},
        openDialog:{type:Boolean,'default':false}, dynamicParams:{type:Object,'default':null} },
    data: function() {
        // same 0-width guard as container-dialog above
        var viewportWidth = $(window).width() || window.innerWidth || 9999;
        return { curComponent:moqui.EmptyComponent, curUrl:"", isHidden:true, dialogStyle:{width:(parseInt(this.width) < viewportWidth ? this.width : viewportWidth) + 'px'}}},
    template:
    '<div :id="id" class="modal dynamic-dialog" aria-hidden="true" style="display: none;" tabindex="-1">' +
        '<div class="modal-dialog" :style="dialogStyle"><div class="modal-content">' +
            '<div class="modal-header"><button type="button" class="close" data-dismiss="modal" aria-label="Close"><span aria-hidden="true">&times;</span></button>' +
                '<h4 class="modal-title">{{title}}</h4></div>' +
            '<div class="modal-body"><component :is="curComponent"></component></div>' +
        '</div></div>' +
    '</div>',
    methods: {
        reload: function() { if (!this.isHidden) { var jqEl = $(this.$el); jqEl.modal('hide'); jqEl.modal('show'); }},
        load: function(url) { this.curUrl = url; }, hide: function() { $(this.$el).modal('hide'); }
    },
    watch: { curUrl: function (newUrl) {
        if (!newUrl || newUrl.length === 0) { this.curComponent = moqui.EmptyComponent; return; }
        var vm = this;
        if (moqui.isPlainObject(this.dynamicParams)) {
            var dpStr = '';
            $.each(this.dynamicParams, function (key, value) {
                var dynVal = $("#" + value).val();
                if (dynVal && dynVal.length) dpStr = dpStr + (dpStr.length > 0 ? '&' : '') + key + '=' + dynVal;
            });
            if (dpStr.length) newUrl = newUrl + (newUrl.indexOf("?") > 0 ? '&' : '?') + dpStr;
        }
        moqui.loadComponent(newUrl, function(comp) {
            comp.mounted = function() {
                var jqEl = $(vm.$el);
                jqEl.find(":not(.noResetSelect2)>select:not(.noResetSelect2)").each(function() { $(this).select2($(this).data('sssResetOpts') || {}); });
                var defFocus = jqEl.find(".default-focus");
                // console.log(defFocus);
                if (defFocus.length) { defFocus.focus(); } else { jqEl.find('form :input:visible:first').focus(); }
            };
            vm.curComponent = comp;
        }, this.id);
    }},
    mounted: function() {
        this.$root.addContainer(this.id, this); var jqEl = $(this.$el); var vm = this;
        jqEl.on("show.bs.modal", function() { vm.curUrl = vm.url; });
        jqEl.on("hidden.bs.modal", function() { vm.isHidden = true; vm.curUrl = ""; $('body > div.tooltip').remove(); });
        jqEl.on("shown.bs.modal", function() { vm.isHidden = false; });
        if (this.openDialog) { jqEl.modal('show'); }
    }
});
/* card #830: a modal's aria-hidden follows whether it is shown. The dialog templates above (and the static
   screen-document-dialog in WebrootVue.vuet.ftl) start with aria-hidden="true" and Bootstrap 3 never changes it, so an
   open dialog stayed hidden from assistive technology while its first input took focus, and Chrome logged "Blocked
   aria-hidden on an element because its descendant retained focus". Hooked on Bootstrap's own steps rather than its
   show / hidden events: a popup nested in a dynamic-dialog stops those events from bubbling (ApplyPaymentDialog's
   Reverse, EditTroubleDialog's delete), so a document listener never saw it. show() calls adjustDialog just before it
   focuses anything, and only when no handler prevented the show; hideModal() calls resetAdjustments once the modal is
   off the screen. The close button is still focused then, so focus leaves the dialog before the attribute goes back, or
   Chrome logs the same warning. Vue does not rewrite the static attribute on a re-render (its value never changes in the
   template), so the change stands. */
(function(modalProto) {
    var adjustDialog = modalProto.adjustDialog, resetAdjustments = modalProto.resetAdjustments;
    modalProto.adjustDialog = function() {
        this.$element.removeAttr('aria-hidden');
        return adjustDialog.apply(this, arguments);
    };
    modalProto.resetAdjustments = function() {
        var el = this.$element[0];
        if (el.contains(document.activeElement)) document.activeElement.blur();
        el.setAttribute('aria-hidden', 'true');
        return resetAdjustments.apply(this, arguments);
    };
})($.fn.modal.Constructor.prototype);
Vue.component('tree-top', {
    template: '<ul :id="id" class="tree-list"><tree-item v-for="model in itemList" :key="model.id" :model="model" :top="top"/></ul>',
    props: { id:{type:String,required:true}, items:{type:[String,Array],required:true}, openPath:String, parameters:Object },
    data: function() { return { urlItems:null, currentPath:null, top:this }},
    computed: {
        itemList: function() { if (this.urlItems) { return this.urlItems; } return moqui.isArray(this.items) ? this.items : []; }
    },
    methods: { },
    mounted: function() { if (moqui.isString(this.items)) {
        this.currentPath = this.openPath;
        var allParms = $.extend({ moquiSessionToken:this.$root.moquiSessionToken, treeNodeId:'#', treeOpenPath:this.openPath }, this.parameters);
        var vm = this; $.ajax({ type:'POST', dataType:'json', url:this.items, headers:{Accept:'application/json'}, data:allParms,
            error:moqui.handleAjaxError, success:function(resp) { vm.urlItems = resp; /*console.info('tree-top response ' + JSON.stringify(resp));*/ } });
    }}
});
Vue.component('tree-item', {
    template:
    '<li :id="model.id">' +
        '<i v-if="isFolder" @click="toggle" class="fa" :class="{\'fa-chevron-right\':!open, \'fa-chevron-down\':open}"></i>' +
        '<i v-else class="fa fa-square-o"></i>' +
        ' <span @click="setSelected">' +
            '<m-link v-if="model.a_attr" :href="model.a_attr.urlText" :load-id="model.a_attr.loadId" :class="{\'text-success\':selected}">{{model.text}}</m-link>' +
            '<span v-if="!model.a_attr" :class="{\'text-success\':selected}">{{model.text}}</span>' +
        '</span>' +
        '<ul v-show="open" v-if="hasChildren"><tree-item v-for="model in model.children" :key="model.id" :model="model" :top="top"/></ul></li>',
    props: { model:Object, top:Object },
    data: function() { return { open:false }},
    computed: {
        isFolder: function() { var children = this.model.children; if (!children) { return false; }
            if (moqui.isArray(children)) { return children.length > 0 } return true; },
        hasChildren: function() { var children = this.model.children; return moqui.isArray(children) && children.length > 0; },
        selected: function() { return this.top.currentPath === this.model.id; }
    },
    watch: { open: function(newVal) { if (newVal) {
        var children = this.model.children;
        var url = this.top.items;
        if (this.open && children && moqui.isBoolean(children) && moqui.isString(url)) {
            var li_attr = this.model.li_attr;
            var allParms = $.extend({ moquiSessionToken:this.$root.moquiSessionToken, treeNodeId:this.model.id,
                treeNodeName:(li_attr && li_attr.treeNodeName ? li_attr.treeNodeName : ''), treeOpenPath:this.top.currentPath }, this.top.parameters);
            var vm = this; $.ajax({ type:'POST', dataType:'json', url:url, headers:{Accept:'application/json'}, data:allParms,
                error:moqui.handleAjaxError, success:function(resp) { vm.model.children = resp; } });
        }
    }}},
    methods: {
        toggle: function() { if (this.isFolder) { this.open = !this.open; } },
        setSelected: function() { this.top.currentPath = this.model.id; this.open = true; }
    },
    mounted: function() { if (this.model.state && this.model.state.opened) { this.open = true; } }
});
/* ========== general field components ========== */
Vue.component('m-editable', {
    props: { id:{type:String,required:true}, labelType:{type:String,'default':'span'}, labelValue:{type:String,required:true},
        url:{type:String,required:true}, urlParameters:{type:Object,'default':{}},
        parameterName:{type:String,'default':'value'}, widgetType:{type:String,'default':'textarea'},
        loadUrl:String, loadParameters:Object, indicator:{type:String,'default':'Saving'}, tooltip:{type:String,'default':'Click to edit'},
        cancel:{type:String,'default':'Cancel'}, submit:{type:String,'default':'Save'} },
    mounted: function() {
        var reqData = $.extend({ moquiSessionToken:this.$root.moquiSessionToken, parameterName:this.parameterName }, this.urlParameters);
        var edConfig = { indicator:this.indicator, tooltip:this.tooltip, cancel:this.cancel, submit:this.submit,
                name:this.parameterName, type:this.widgetType, cssclass:'editable-form', submitdata:reqData };
        if (this.loadUrl && this.loadUrl.length > 0) {
            var vm = this; edConfig.loadurl = this.loadUrl; edConfig.loadtype = "POST";
            edConfig.loaddata = function(value) { return $.extend({ currentValue:value, moquiSessionToken:vm.$root.moquiSessionToken }, vm.loadParameters); };
        }
        $(this.$el).editable(this.url, edConfig);
    },
    render: function(createEl) { return createEl(this.labelType, { attrs:{ id:this.id, 'class':'editable-label' }, domProps: { innerHTML:this.labelValue } }); }
});

/* ========== form components ========== */
Vue.component('m-form', {
    props: { action:{type:String,required:true}, method:{type:String,'default':'POST'}, excludeEmptyFields:Boolean,
        submitMessage:String, submitReloadId:String, submitHideId:String, focusField:String, noValidate:Boolean },
    data: function() { return { fields:{}, fieldsChanged:{}, buttonClicked:null }},
    template: '<form @submit.prevent="submitForm" autocapitalize="off" autocomplete="off"><slot></slot></form>',
    methods: {
        submitForm: function submitForm() {
            var jqEl = $(this.$el);
            if (this.noValidate || jqEl.valid()) {
                // get button pressed value and disable ASAP to avoid double submit
                var btnName = null, btnValue = null;
                var $btn = $(this.buttonClicked || document.activeElement);
                if ($btn.length && jqEl.has($btn) && $btn.is('button[type="submit"], input[type="submit"], input[type="image"]')) {
                    if ($btn.is('[name]')) { btnName = $btn.attr('name'); btnValue = $btn.val(); }
                    $btn.prop('disabled', true);
                    setTimeout(function() { $btn.prop('disabled', false); }, 3000);
                }
                var formData = new FormData(this.$el);
                $.each(this.fields, function (key, value) { formData.append(key, value); });

                var fieldsToRemove = [];
                // NOTE: using iterator directly to avoid using 'for of' which requires more recent ES version (for minify, browser compatibility)
                var formDataIterator = formData.entries()[Symbol.iterator]();
                while (true) {
                    var iterEntry = formDataIterator.next();
                    if (iterEntry.done) break;
                    var pair = iterEntry.value;
                    var fieldName = pair[0];
                    var fieldValue = pair[1];
                    if (this.excludeEmptyFields && (!fieldValue || !fieldValue.length)) fieldsToRemove.push(fieldName);
                }
                for (var ftrIdx = 0; ftrIdx < fieldsToRemove.length; ftrIdx++) formData['delete'](fieldsToRemove[ftrIdx]);

                formData.append('moquiSessionToken', this.$root.moquiSessionToken);
                if (btnName) { formData.append(btnName, btnValue); }

                // console.info('m-form parameters ' + JSON.stringify(formData));
                // for (var key of formData.keys()) { console.log('m-form key ' + key + ' val ' + JSON.stringify(formData.get(key))); }
                this.$root.loading++;
                var formEl = this.$el;
                $.ajax({ type:this.method, url:(this.$root.appRootPath + this.action), data:formData, contentType:false, processData:false,
                    headers:{Accept:'application/json'}, success:this.handleResponse,
                    error:function(jqXHR, textStatus, errorThrown) {
                        moqui.handleLoadError(jqXHR, textStatus, errorThrown);
                        moqui.reopenMore(formEl, jqXHR.responseJSON && jqXHR.responseJSON.validationErrors); // #1487
                    } });
            } else if (!this.noValidate) {
                moqui.reopenMore(this.$el); // #1487
                // For convenience, attempt to focus the first invalid element.
                // Begin by finding the first invalid input
                var invEle = jqEl.find('div.has-error input, div.has-error select, div.has-error textarea').first();
                if (invEle.length) {
                    // If the element is inside a collapsed panel, attempt to open it.
                    // Find parent (if it exists) with class .panel-collapse.collapse (works for accordion and regular panels)
                    var nearestPanel = invEle.parents('div.panel-collapse.collapse').last();
                    if (nearestPanel.length) {
                        // Only bother if the panel is not currently open
                        if (!nearestPanel.hasClass('in')) {
                            // From there find sibling with class panel-heading
                            var panelHeader = nearestPanel.prevAll('div.panel-heading').last();
                            if (panelHeader.length) {
                                // Here is where accordion and regular panels diverge.
                                var panelLink = panelHeader.find('a[data-toggle="collapse"]').first();
                                if (panelLink.length) panelLink.click();
                                else panelHeader.click();
                                setTimeout(function() { invEle.focus(); }, 250);
                            } else invEle.focus();
                        } else invEle.focus();
                    } else invEle.focus();
                }
            }
        },
        handleResponse: function(resp) {
            this.$root.loading--;
            var notified = false;
            // console.info('m-form response ' + JSON.stringify(resp));
            if (resp && moqui.isPlainObject(resp)) {
                notified = moqui.notifyMessages(resp.messageInfos, resp.errors, resp.validationErrors);
                if (resp.screenUrl && resp.screenUrl.length > 0) { this.$root.setUrl(resp.screenUrl); }
                else if (resp.redirectUrl && resp.redirectUrl.length > 0) { window.location.href = resp.redirectUrl; }
            } else { console.warn('m-form no response or non-JSON response: ' + JSON.stringify(resp)) }
            var hideId = this.submitHideId; if (hideId && hideId.length > 0) { $('#' + hideId).modal('hide'); }
            var reloadId = this.submitReloadId; if (reloadId && reloadId.length > 0) { this.$root.reloadContainer(reloadId); }
            var subMsg = this.submitMessage;
            if (subMsg && subMsg.length) {
                var responseText = resp; // this is set for backward compatibility in case message relies on responseText as in old JS
                var message = eval('"' + subMsg + '"');
                $.notify(new moqui.NotifyOptions(message, null, 'success', null), moqui.notifyOpts);
                moqui.webrootVue.addNotify(message, 'success');
            } else if (!notified) {
                $.notify(new moqui.NotifyOptions("Submit successful", null, 'success', null), moqui.notifyOpts);
            }
        },
        fieldChange: function (evt) {
            var targetDom = evt.delegateTarget; var targetEl = $(targetDom);
            if (targetEl.hasClass("input-group") && targetEl.children("input").length) {
                // special case for date-time using bootstrap-datetimepicker
                targetEl = targetEl.children("input").first();
                targetDom = targetEl.get(0);
            }
            var changed = false;
            if (targetDom.nodeName === "INPUT" || targetDom.nodeName === "TEXTAREA") {
                if (targetEl.attr("type") === "radio" || targetEl.attr("type") === "checkbox") {
                    changed = targetDom.checked !== targetDom.defaultChecked; }
                else { changed = targetDom.value !== targetDom.defaultValue; }
            } else if (targetDom.nodeName === "SELECT") {
                // TODO: doesn't seem to work with select2, always shows changed; defaultSelected may not work as set by JS
                if (targetDom.multiple) {
                    var optLen = targetDom.options.length;
                    for (var i = 0; i < optLen; i++) {
                        var opt = targetDom.options[i];
                        if (opt.selected !== opt.defaultSelected) { changed = true; break; }
                    }
                } else {
                    try {
                        changed = !targetDom.options[targetDom.selectedIndex].defaultSelected;
                    } catch (error) {
                        changed = true;
                    }
                }
            }
            // console.log("changed? " + changed + " node " + targetDom.nodeName + " type " + targetEl.attr("type") + " " + targetEl.attr("name") + " to " + targetDom.value + " default " + targetDom.defaultValue);
            // console.log(targetDom.defaultValue);
            if (changed) {
                this.$set(this.fieldsChanged, targetEl.attr("name"), true);
                targetEl.parents(".form-group").children("label").addClass("is-changed");
                targetEl.parents(".form-group").find(".select2-selection").addClass("is-changed");
                targetEl.addClass("is-changed");
            } else {
                this.$set(this.fieldsChanged, targetEl.attr("name"), false);
                targetEl.parents(".form-group").children("label").removeClass("is-changed");
                targetEl.parents(".form-group").find(".select2-selection").removeClass("is-changed");
                targetEl.removeClass("is-changed");
            }
            // a date range's one label shows a change to either date (#1113)
            var rangeEl = targetEl.closest(".aspen-date-range");
            if (rangeEl.length) rangeEl.children("label").toggleClass("is-changed", rangeEl.find("input.is-changed").length > 0);
        }
    },
    mounted: function() {
        var vm = this;
        var jqEl = $(this.$el);
        // ignore: name-less, never-validatable form controls (select2/selectivity/typeahead search
        // inputs, plain buttons) so the MoquiLib elements() override doesn't console.error "has no
        // name assigned" for each on every valid() call (card #913). ':hidden' is the plugin default
        // and MUST stay in the list: setting ignore REPLACES the default rather than extending it. No
        // validation change — a control without a name has no rules and was always filtered out
        // right after the warning. contenteditable deliberately not ignored (the override names it).
        if (!this.noValidate) jqEl.validate({ errorClass: 'help-block', errorElement: 'span',
            // sssonline (Simple Report #1155): a field's tooltip is its title attribute, which jQuery Validate would show as
            // the error message ("documentName" instead of "This field is required.")
            ignoreTitle: true,
            // #1487: the fields of a closed More group are checked too, so a bad value in one cannot slip past
            ignore: '[type="hidden"], :hidden:not(.aspen-more-fields *), input:not([name]), button:not([name]), select:not([name]), textarea:not([name])',
            highlight: function(element, errorClass, validClass) { $(element).parents('.form-group').removeClass('has-success').addClass('has-error'); },
            unhighlight: function(element, errorClass, validClass) { $(element).parents('.form-group').removeClass('has-error').addClass('has-success'); }
        });
        if (this.focusField && this.focusField.length > 0) jqEl.find('[name^="' + this.focusField + '"]').addClass('default-focus').focus();
        // watch changed fields
        jqEl.find(':input').on('change', this.fieldChange);
        // special case for date-time using bootstrap-datetimepicker
        jqEl.find('div.input-group.date').on('change', this.fieldChange);
        // watch button clicked
        jqEl.find('button[type="submit"], input[type="submit"], input[type="image"]').on('click', function() { vm.buttonClicked = this; });
    }
});
Vue.component('form-link', {
    props: { action:{type:String,required:true}, focusField:String, noValidate:Boolean, bodyParameterNames:Array },
    data: function() { return { fields:{} }},
    template: '<form @submit.prevent="submitForm" autocapitalize="off" autocomplete="off"><slot :clearForm="clearForm"></slot></form>',
    methods: {
        submitForm: function() {
            var jqEl = $(this.$el);
            if (this.noValidate || jqEl.valid()) {
                // get button pressed value and disable ASAP to avoid double submit
                var btnName = null, btnValue = null;
                var $btn = $(document.activeElement);
                if ($btn.length && jqEl.has($btn) && $btn.is('button[type="submit"], input[type="submit"], input[type="image"]')) {
                    if ($btn.is('[name]')) { btnName = $btn.attr('name'); btnValue = $btn.val(); }
                    $btn.prop('disabled', true);
                    setTimeout(function() { $btn.prop('disabled', false); }, 3000);
                }
                var parmList = jqEl.serializeArray();
                $.each(this.fields, function (key, value) { parmList.push({name:key, value:value}); });
                var extraList = [];
                var plainKeyList = [];
                var parmStr = "";
                var bodyParameters = null;
                for (var pi=0; pi<parmList.length; pi++) {
                    var parm = parmList[pi]; var key = parm.name; var value = parm.value;
                    if (value.trim().length === 0 || key === "moquiSessionToken" || key === "moquiFormName" || key.indexOf('[]') > 0) continue;
                    if (key.indexOf("_op") > 0 || key.indexOf("_not") > 0 || key.indexOf("_ic") > 0) {
                        extraList.push(parm);
                    } else {
                        plainKeyList.push(key);
                        if (this.bodyParameterNames && this.bodyParameterNames.indexOf(key) >= 0) {
                            if (!bodyParameters) bodyParameters = {};
                            bodyParameters[key] = value;
                        } else {
                            if (parmStr.length > 0) { parmStr += '&'; }
                            parmStr += (encodeURIComponent(key) + '=' + encodeURIComponent(value));
                        }
                    }
                }
                for (var ei=0; ei<extraList.length; ei++) {
                    var eparm = extraList[ei]; var keyName = eparm.name.substring(0, eparm.name.indexOf('_'));
                    if (plainKeyList.indexOf(keyName) >= 0) {
                        if (parmStr.length > 0) { parmStr += '&'; }
                        parmStr += (encodeURIComponent(eparm.name) + '=' + encodeURIComponent(eparm.value));
                    }
                }
                if (btnName && btnValue && btnValue.trim().length) {
                    if (parmStr.length > 0) { parmStr += '&'; }
                    parmStr += (encodeURIComponent(btnName) + '=' + encodeURIComponent(btnValue));
                }
                var url = this.action;
                if (url.indexOf('?') > 0) { url = url + '&' + parmStr; } else { url = url + '?' + parmStr; }
                // console.log("form-link url " + url + " bodyParameters " + JSON.stringify(bodyParameters));
                this.$root.setUrl(url, bodyParameters);
            }
        },
        clearForm: function() {
            var jqEl = $(this.$el);
            jqEl.find(':radio, :checkbox').removeAttr('checked');
            jqEl.find('textarea, :text, select').val('').trigger('change');
        }
    },
    mounted: function() {
        var jqEl = $(this.$el);
        // same ignore as m-form above (card #913): find-form submits hit the same unconditional warn
        if (!this.noValidate) jqEl.validate({ errorClass: 'help-block', errorElement: 'span',
            // sssonline (Simple Report #1155): a field's tooltip is its title attribute, which jQuery Validate would show as
            // the error message ("documentName" instead of "This field is required.")
            ignoreTitle: true,
            ignore: ':hidden, input:not([name]), button:not([name]), select:not([name]), textarea:not([name])',
            highlight: function(element, errorClass, validClass) { $(element).parents('.form-group').removeClass('has-success').addClass('has-error'); },
            unhighlight: function(element, errorClass, validClass) { $(element).parents('.form-group').removeClass('has-error').addClass('has-success'); }
        });
        if (this.focusField && this.focusField.length > 0) jqEl.find('[name=' + this.focusField + ']').addClass('default-focus').focus();
    }
});

Vue.component('form-paginate', {
    props: { paginate:Object, formList:Object },
    template:
    '<ul v-if="paginate" class="pagination">' +
        '<template v-if="paginate.pageIndex > 0">' +
            '<li><a href="#" @click.prevent="setIndex(0)"><i class="fa fa-fast-backward"></i></a></li>' +
            '<li><a href="#" @click.prevent="setIndex(paginate.pageIndex-1)" title="Paginate Backward: Hover over list, press Shift, and Scroll up"><i class="fa fa-backward"></i></a></li></template>' +
        '<template v-else><li><span><i class="fa fa-fast-backward"></i></span></li><li><span><i class="fa fa-backward"></i></span></li></template>' +
        '<li v-for="prevIndex in prevArray"><a href="#" @click.prevent="setIndex(prevIndex)" title="Paginate Backward: Hover over list, press Shift, and Scroll up">{{prevIndex+1}}</a></li>' +
        '<li><m-link :href="$root.currentLinkPath + \'?pageIndex=\' + paginate.pageIndex">Page {{paginate.pageIndex+1}} of {{paginate.pageMaxIndex+1}} ({{paginate.pageRangeLow}} - {{paginate.pageRangeHigh}} of {{paginate.count}})</m-link></li>' +
        '<li v-for="nextIndex in nextArray"><a href="#" @click.prevent="setIndex(nextIndex)" title="Paginate Forward: Hover over list, press Shift, and Scroll down">{{nextIndex+1}}</a></li>' +
        '<template v-if="paginate.pageIndex < paginate.pageMaxIndex">' +
            '<li><a href="#" @click.prevent="setIndex(paginate.pageIndex+1)" title="Paginate Forward: Hover over list, press Shift, and Scroll down"><i class="fa fa-forward"></i></a></li>' +
            '<li><a href="#" @click.prevent="setIndex(paginate.pageMaxIndex)"><i class="fa fa-fast-forward"></i></a></li></template>' +
        '<template v-else><li><span><i class="fa fa-forward"></i></span></li><li><span><i class="fa fa-fast-forward"></i></span></li></template>' +
    '</ul>',
    computed: {
        prevArray: function() {
            var pag = this.paginate; var arr = []; if (!pag || pag.pageIndex < 1) return arr;
            var pageIndex = pag.pageIndex; var indexMin = pageIndex - 3; if (indexMin < 0) { indexMin = 0; } var indexMax = pageIndex - 1;
            while (indexMin <= indexMax) { arr.push(indexMin++); } return arr;
        },
        nextArray: function() {
            var pag = this.paginate; var arr = []; if (!pag || pag.pageIndex >= pag.pageMaxIndex) return arr;
            var pageIndex = pag.pageIndex; var pageMaxIndex = pag.pageMaxIndex;
            var indexMin = pageIndex + 1; var indexMax = pageIndex + 3; if (indexMax > pageMaxIndex) { indexMax = pageMaxIndex; }
            while (indexMin <= indexMax) { arr.push(indexMin++); } return arr;
        }
    },
    methods: { setIndex: function(newIndex) {
        if (this.formList) { this.formList.setPageIndex(newIndex); } else { this.$root.setParameters({pageIndex:newIndex}); }
    }}
});
Vue.component('form-go-page', {
    props: { idVal:{type:String,required:true}, maxIndex:Number, formList:Object },
    template:
    '<form v-if="!formList || (formList.paginate && formList.paginate.pageMaxIndex > 4)" @submit.prevent="goPage" class="form-inline" :id="idVal+\'_GoPage\'">' +
        '<div class="form-group">' +
            '<label class="sr-only" :for="idVal+\'_GoPage_pageIndex\'">Page Number</label>' +
            '<input type="text" class="form-control" size="6" name="pageIndex" :id="idVal+\'_GoPage_pageIndex\'" placeholder="Page #">' +
        '</div><button type="submit" class="btn btn-default">Go</button>' +
    '</form>',
    methods: { goPage: function() {
        var formList = this.formList;
        var jqEl = $('#' + this.idVal + '_GoPage_pageIndex');
        var newIndex = jqEl.val() - 1;
        if (newIndex < 0 || (formList && newIndex > formList.paginate.pageMaxIndex) || (this.maxIndex && newIndex > this.maxIndex)) {
            jqEl.parents('.form-group').addClass('has-error');
        } else {
            jqEl.parents('.form-group').removeClass('has-error');
            if (formList) { formList.setPageIndex(newIndex); } else { this.$root.setParameters({pageIndex:newIndex}); }
            jqEl.val('');
        }
    }}
});
Vue.component('form-list', {
    // rows can be a full path to a REST service or transition, a plain form name on the current screen, or a JS Array with the actual rows
    props: { name:{type:String,required:true}, id:String, rows:{type:[String,Array],required:true}, search:{type:Object},
            action:String, multi:Boolean, skipForm:Boolean, skipHeader:Boolean, headerForm:Boolean, headerDialog:Boolean,
            savedFinds:Boolean, selectColumns:Boolean, allButton:Boolean, csvButton:Boolean, textButton:Boolean, pdfButton:Boolean,
            columns:[String,Number] },
    data: function() { return { rowList:[], paginate:null, searchObj:null, moqui:moqui } },
    // slots (props): headerForm (search), header (search), nav (), rowForm (fields), row (fields)
    // TODO: QuickSavedFind drop-down
    // TODO: change find options form to update searchObj and run fetchRows instead of changing main page and reloading
    // TODO: update window url on paginate and other searchObj update?
    // TODO: review for actual static (no server side rendering, cachable)
    template:
    '<div>' +
        '<template v-if="!multi && !skipForm">' +
            '<m-form v-for="(fields, rowIndex) in rowList" :name="idVal+\'_\'+rowIndex" :id="idVal+\'_\'+rowIndex" :action="action">' +
                '<slot name="rowForm" :fields="fields"></slot></m-form></template>' +
        '<m-form v-if="multi && !skipForm" :name="idVal" :id="idVal" :action="action">' +
            '<input type="hidden" name="moquiFormName" :value="name"><input type="hidden" name="_isMulti" value="true">' +
            '<template v-for="(fields, rowIndex) in rowList"><slot name="rowForm" :fields="fields"></slot></template></m-form>' +
        '<form-link v-if="!skipHeader && headerForm && !headerDialog" :name="idVal+\'_header\'" :id="idVal+\'_header\'" :action="$root.currentLinkPath">' +
            '<input v-if="searchObj && searchObj.orderByField" type="hidden" name="orderByField" :value="searchObj.orderByField">' +
            '<slot name="headerForm"  :search="searchObj"></slot></form-link>' +
        '<div class="table-scroll-wrapper"><table class="table table-striped table-hover table-condensed" :id="idVal+\'_table\'"><thead>' +
            '<tr class="form-list-nav-row"><th :colspan="columns?columns:\'100\'"><nav class="form-list-nav">' +
                '<button v-if="savedFinds || headerDialog" :id="idVal+\'_hdialog_button\'" type="button" data-toggle="modal" :data-target="\'#\'+idVal+\'_hdialog\'" data-original-title="Find Options" data-placement="bottom" class="btn btn-default"><i class="fa fa-share"></i> Find Options</button>' +
                '<button v-if="selectColumns" :id="idVal+\'_SelColsDialog_button\'" type="button" data-toggle="modal" :data-target="\'#\'+idVal+\'_SelColsDialog\'" data-original-title="Columns" data-placement="bottom" class="btn btn-default"><i class="fa fa-share"></i> Columns</button>' +
                '<form-paginate :paginate="paginate" :form-list="this"></form-paginate>' +
                '<form-go-page :id-val="idVal" :form-list="this"></form-go-page>' +
                '<a v-if="csvButton" :href="csvUrl" class="btn btn-default">CSV</a>' +
                '<button v-if="textButton" :id="idVal+\'_TextDialog_button\'" type="button" data-toggle="modal" :data-target="\'#\'+idVal+\'_TextDialog\'" data-original-title="Text" data-placement="bottom" class="btn btn-default"><i class="fa fa-share"></i> Text</button>' +
                '<button v-if="pdfButton" :id="idVal+\'_PdfDialog_button\'" type="button" data-toggle="modal" :data-target="\'#\'+idVal+\'_PdfDialog\'" data-original-title="PDF" data-placement="bottom" class="btn btn-default"><i class="fa fa-share"></i> PDF</button>' +
                '<slot name="nav"></slot>' +
            '</nav></th></tr>' +
            '<slot name="header" :search="searchObj"></slot>' +
        '</thead><tbody><tr v-for="(fields, rowIndex) in rowList"><slot name="row" :fields="fields" :row-index="rowIndex" :moqui="moqui"></slot></tr>' +
        '</tbody></table></div>' +
    '</div>',
    computed: {
        idVal: function() { if (this.id && this.id.length > 0) { return this.id; } else { return this.name; } },
        csvUrl: function() { return this.$root.currentPath + '?' + moqui.objToSearch($.extend({}, this.searchObj,
                { renderMode:'csv', pageNoLimit:'true', lastStandalone:'true', saveFilename:(this.name + '.csv') })); }
    },
    methods: {
        fetchRows: function() {
            if (moqui.isArray(this.rows)) { console.warn('Tried to fetch form-list-body rows but rows prop is an array'); return; }
            var vm = this;
            var searchObj = this.search; if (!searchObj) { searchObj = this.$root.currentParameters; }
            var url = this.rows; if (url.indexOf('/') === -1) { url = this.$root.currentPath + '/actions/' + url; }
            console.info("Fetching rows with url " + url + " searchObj " + JSON.stringify(searchObj));
            $.ajax({ type:"GET", url:url, data:searchObj, dataType:"json", headers:{Accept:'application/json'},
                     error:moqui.handleAjaxError, success: function(list, status, jqXHR) {
                if (list && moqui.isArray(list)) {
                    var getHeader = jqXHR.getResponseHeader;
                    var count = Number(getHeader("X-Total-Count"));
                    if (count && !isNaN(count)) {
                        vm.paginate = { count:Number(count), pageIndex:Number(getHeader("X-Page-Index")),
                            pageSize:Number(getHeader("X-Page-Size")), pageMaxIndex:Number(getHeader("X-Page-Max-Index")),
                            pageRangeLow:Number(getHeader("X-Page-Range-Low")), pageRangeHigh:Number(getHeader("X-Page-Range-High")) };
                    }
                    vm.rowList = list;
                    console.info("Fetched " + list.length + " rows, paginate: " + JSON.stringify(vm.paginate));
                }
            }});
        },
        setPageIndex: function(newIndex) {
            if (!this.searchObj) { this.searchObj = { pageIndex:newIndex }} else { this.searchObj.pageIndex = newIndex; }
            this.fetchRows();
        }
    },
    watch: {
        rows: function(newRows) { if (moqui.isArray(newRows)) { this.rowList = newRows; } else { this.fetchRows(); } },
        search: function () { this.fetchRows(); }
    },
    mounted: function() {
        if (this.search) { this.searchObj = this.search; } else { this.searchObj = this.$root.currentParameters; }
        if (moqui.isArray(this.rows)) { this.rowList = this.rows; } else { this.fetchRows(); }
    }
});

/* ========== form field widget components ========== */
Vue.component('date-time', {
    props: { id:String, name:{type:String,required:true}, value:String, type:{type:String,'default':'date-time'},
        size:String, format:String, tooltip:String, form:String, required:String, autoYear:String, autoMonth:String, minuteStep:{type:Number,'default':5 } },
    template:
    '<div v-if="type==\'time\'" class="input-group time" :id="id">' +
        '<input type="text" class="form-control" :pattern="timePattern" :id="id?(id+\'_itime\'):\'\'" :name="name" :value="displayVal" :size="sizeVal" :form="form">' +
        '<span class="input-group-addon"><span class="fa fa-clock-o"></span></span>' +
    '</div>' +
    '<div v-else class="input-group date" :id="id">' +
        '<input ref="dateInput" @focus="focusDate" @blur="blurDate" type="text" class="form-control" :id="id?(id+\'_idate\'):\'\'" :name="name" :value="displayVal" :size="sizeVal" :form="form" :required="required == \'required\' ? true : false">' +
        '<span class="input-group-addon"><span class="fa fa-calendar"></span></span>' +
    '</div>',
    methods: {
        focusDate: function() {
            if (this.type === 'time' || (this.autoYear === 'false' && this.autoMonth === 'false')) return;
            var inputEl = $(this.$refs.dateInput); var curVal = inputEl.val();
            if (!curVal || !curVal.length) {
                if (this.autoMonth && !(this.autoMonth === 'false')) {
                    var nowDate = new Date();
                    var startYear = (this.autoYear && this.autoYear.match(/^[12]\d\d\d$/)) ? this.autoYear : nowDate.getFullYear();
                    var startMonth = this.autoMonth.match(/^[01]?\d$/) ? this.autoMonth : nowDate.getMonth() + 1;
                    inputEl.val(startYear.toString() + '-' + startMonth.toString().padStart(2, '0'));
                } else {
                    var startYear = (this.autoYear && this.autoYear.match(/^[12]\d\d\d$/)) ? this.autoYear : new Date().getFullYear();
                    inputEl.val(startYear);
                }
            }
        },
        blurDate: function() {
            if (this.type === 'time') return;
            var inputEl = $(this.$refs.dateInput); var curVal = inputEl.val();
            // console.log("date/time unfocus val " + curVal);
            // if contains 'd ' (month/day missing, or month specified but date missing or partial) clear input
            // Sufficient to check for just 'd', since the mask handles any scenario where there would only be a single 'd'
            if (curVal.indexOf('d') > 0) { inputEl.val(''); inputEl.trigger("change"); return; }
            // default time to noon, or minutes to 00
            if (curVal.indexOf('hh:mm') > 0) { inputEl.val(curVal.replace('hh:mm', '12:00')); inputEl.trigger("change"); return; }
            if (curVal.indexOf(':mm') > 0) { inputEl.val(curVal.replace(':mm', ':00')); inputEl.trigger("change"); return; }
        }
    },
    computed: {
        formatVal: function() { var format = this.format; if (format && format.length > 0) { return format; }
            return this.type === 'time' ? 'HH:mm' : (this.type === 'date' ? 'YYYY-MM-DD' : 'YYYY-MM-DD HH:mm'); },
        // what the input actually renders (card #899): the incoming value re-formatted to formatVal.
        // The raw value can carry a time a type="date" field must not show ("2026-08-09 00:00" — a
        // String value bypasses server-side formatting), and the picker runs useStrict so an input it
        // cannot parse is BLANKED on mount, not reformatted. Parse leniently against the display
        // format plus the common server shapes and re-format; the displayed value is also what posts,
        // so a type="date" field genuinely posts date-only (the framework parses "YYYY-MM-DD" fine).
        // An unparseable value falls through unchanged, same as before.
        displayVal: function() {
            var value = this.value;
            if (!value || !value.length) return value;
            var parseFormats = [this.formatVal].concat(this.extraFormatsVal,
                ['YYYY-MM-DD HH:mm:ss.S', 'YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD HH:mm', 'YYYY-MM-DD', moment.ISO_8601]);
            var m = moment(value, parseFormats);
            return m.isValid() ? m.format(this.formatVal) : value;
        },
        extraFormatsVal: function() { return this.type === 'time' ? ['LT', 'LTS', 'HH:mm'] :
            (this.type === 'date' ? ['l', 'L', 'YYYY-MM-DD'] : ['YYYY-MM-DD HH:mm', 'YYYY-MM-DD HH:mm:ss', 'MM/DD/YYYY HH:mm']); },
        sizeVal: function() { var size = this.size; if (size && size.length > 0) { return size; }
            return this.type === 'time' ? '9' : (this.type === 'date' ? '10' : '16'); },
        timePattern: function() { return '^(?:(?:([01]?\\d|2[0-3]):)?([0-5]?\\d):)?([0-5]?\\d)$'; }
    },
    mounted: function() {
        var vm = this;
        var value = this.value;
        var format = this.formatVal;
        var jqEl = $(this.$el);
        if (this.type === "time") {
            jqEl.datetimepicker({toolbarPlacement:'top', debug:false, showClose:true, showClear:true, showTodayButton:true, useStrict:true,
                defaultDate:(value && value.length ? moment(value,this.formatVal) : null), format:format,
                extraFormats:this.extraFormatsVal, stepping:this.minuteStep, locale:this.$root.locale,
                keyBinds: {up: function () { if(this.date()) this.date(this.date().clone().add(1, 'H')); },
                           down: function () { if(this.date()) this.date(this.date().clone().subtract(1, 'H')); },
                           'control up': null, 'control down': null,
                           'shift up': function () { if(this.date()) this.date(this.date().clone().add(this.stepping(), 'm')); },
                           'shift down': function () { if(this.date()) this.date(this.date().clone().subtract(this.stepping(), 'm')); }}});
            jqEl.on("dp.change", function() { jqEl.val(jqEl.find("input").first().val()); jqEl.trigger("change"); vm.$emit('input', this.value); })

            jqEl.val(jqEl.find("input").first().val());

            if (this.tooltip && this.tooltip.length) jqEl.tooltip({ title: this.tooltip, placement: "auto", trigger: "hover", container: "body" }).on('click', function(){ $(this).tooltip('hide'); });
        } else {
            jqEl.datetimepicker({toolbarPlacement:'top', debug:false, showClose:true, showClear:true, showTodayButton:true, useStrict:true,
                defaultDate:(value && value.length ? moment(value,this.formatVal) : null), format:format,
                extraFormats:this.extraFormatsVal, stepping:this.minuteStep, locale:this.$root.locale,
                keyBinds: {up: function () { if(this.date()) this.date(this.date().clone().add(1, 'd')); },
                           down: function () { if(this.date()) this.date(this.date().clone().subtract(1, 'd')); },
                           'alt up': function () { if(this.date()) this.date(this.date().clone().add(1, 'M')); },
                           'alt down': function () { if(this.date()) this.date(this.date().clone().subtract(1, 'M')); },
                           'control up': null, 'control down': null,
                           'shift up': function () { if(this.date()) this.date(this.date().clone().add(1, 'y')); },
                           'shift down': function () { if(this.date()) this.date(this.date().clone().subtract(1, 'y')); } }});
            jqEl.on("dp.change", function() { jqEl.val(jqEl.find("input").first().val()); jqEl.trigger("change"); vm.$emit('input', this.value); })

            jqEl.val(jqEl.find("input").first().val());

            if (this.tooltip && this.tooltip.length) jqEl.tooltip({ title: this.tooltip, placement: "auto", trigger: "hover", container: "body" }).on('click', function(){ $(this).tooltip('hide'); });
        }
        // The picker widget renders nested beside the input, so any overflow:auto/hidden ancestor
        // (panel-body, dialogs, grid cells) clips it. This library version's widgetParent option can't
        // target body (its place() throws when no non-static ancestor exists), so instead move the
        // freshly-built widget to body on every open and position it with document-relative offsets.
        // Safe with the library lifecycle: hide() works on its retained widget reference and rebuilds
        // per open, and the widget's mousedown guard (blur prevention) travels with the node. z-index
        // above bootstrap modals (1050) so pickers inside container-dialogs stay on top.
        jqEl.on('dp.show', function() {
            var widget = jqEl.find('.bootstrap-datetimepicker-widget').last();
            if (!widget.length) return;
            var offset = jqEl.offset(); var css = { 'z-index': 1100, bottom: 'auto', right: 'auto' };
            if (widget.hasClass('top')) { css.top = (offset.top - widget.outerHeight()) + 'px'; }
            else { css.top = (offset.top + jqEl.outerHeight()) + 'px'; }
            var left = widget.hasClass('pull-right') ? (offset.left + jqEl.outerWidth() - widget.outerWidth()) : offset.left;
            css.left = Math.max(4, Math.min(left, $(window).width() - widget.outerWidth() - 4)) + 'px';
            widget.appendTo('body').css(css);
        });
        if (format === "YYYY-MM-DD") { jqEl.find('input').inputmask("yyyy-mm-dd", { clearIncomplete:false, clearMaskOnLostFocus:true, showMaskOnFocus:true, showMaskOnHover:false, removeMaskOnSubmit:false }); }
        if (format === "YYYY-MM-DD HH:mm") { jqEl.find('input').inputmask("yyyy-mm-dd hh:mm", { clearIncomplete:false, clearMaskOnLostFocus:true, showMaskOnFocus:true, showMaskOnHover:false, removeMaskOnSubmit:false }); }
    }
});
moqui.dateOffsets = [{id:'0',text:'This'},{id:'-1',text:'Last'},{id:'1',text:'Next'},
    {id:'-2',text:'-2'},{id:'2',text:'+2'},{id:'-3',text:'-3'},{id:'-4',text:'-4'},{id:'-6',text:'-6'},{id:'-12',text:'-12'}];
moqui.datePeriods = [{id:'day',text:'Day'},{id:'7d',text:'7 Days'},{id:'30d',text:'30 Days'},{id:'week',text:'Week'},{id:'weeks',text:'Weeks'},
    {id:'month',text:'Month'},{id:'months',text:'Months'},{id:'quarter',text:'Quarter'},{id:'year',text:'Year'},{id:'7r',text:'+/-7d'},{id:'30r',text:'+/-30d'}];
moqui.emptyOpt = {id:'',text:'\u00a0'};
Vue.component('date-period', {
    props: { name:{type:String,required:true}, id:String, allowEmpty:Boolean, offset:String, period:String, date:String,
        fromDate:String, thruDate:String, fromThruType:{type:String,'default':'date'}, form:String },
    data: function() { return { fromThruMode:false, dateOffsets:moqui.dateOffsets.slice(), datePeriods:moqui.datePeriods.slice() } },
    template:
    '<div v-if="fromThruMode"><date-time :name="name+\'_from\'" :id="id+\'_from\'" :form="form" :type="fromThruType" :value="fromDate"/> - ' +
        '<date-time :name="name+\'_thru\'" :id="id+\'_thru\'" :form="form" :type="fromThruType" :value="thruDate"/>' +
        ' <i @click="toggleMode" class="fa fa-arrows-v"></i></div>' +
    '<div v-else class="date-period" :id="id">' +
        '<drop-down :name="name+\'_poffset\'" :options="dateOffsets" :value="offset" :allow-empty="allowEmpty" :form="form"></drop-down> ' +
        '<drop-down :name="name+\'_period\'" :options="datePeriods" :value="period" :allow-empty="allowEmpty" :form="form"></drop-down> ' +
        '<date-time :name="name+\'_pdate\'" :id="id+\'_pdate\'" :form="form" type="date" :value="date"/>' +
        ' <i @click="toggleMode" class="fa fa-arrows-h"></i></div>',
    methods: { toggleMode: function() { this.fromThruMode = !this.fromThruMode; } },
    beforeMount: function() { if (((this.fromDate && this.fromDate.length) || (this.thruDate && this.thruDate.length))) this.fromThruMode = true; }
});
Vue.component('drop-down', {
    props: { options:Array, value:[Array,String], combo:Boolean, allowEmpty:Boolean, prioritySearch:Boolean, multiple:String, submitOnSelect:Boolean, optionsUrl:String, ignoreKey:{type:Boolean,'default':false},
        serverSearch:{type:Boolean,'default':false}, serverDelay:{type:Number,'default':10}, serverMinLength:{type:Number,'default':1},
        optionsParameters:Object, labelField:String, valueField:String, dependsOn:Object, dependsOptional:Boolean,
        dependsEmptyText:String, dependsEmptyTexts:Object, optionsLoadInit:Boolean, form:String, tooltip:String, placeholder:String },
    data: function() { return { curData:null, s2Opts:null, lastVal:null, clearedByUser:false } },
    template: '<select :form="form" :data-title="tooltip"><slot></slot></select>',
    methods: {
        processOptionList: function(list, page, term) {
            var newData = [];
            // Defensive: callers (notably the depends-on listener for multi-select dynamic-options)
            // may pass term as an Array (the captured this.value). Coerce non-strings to '' so .trim()
            // never throws "term.trim is not a function" and breaks the success handler.
            var termStr = (typeof term === 'string') ? term : '';
            // funny case where select2 specifies no option.@value if empty so &nbsp; ends up passed with form submit; now filtered on server for \u00a0 only and set to null
            // Multi-select check mirrors the initial-mount logic below which already skips the
            // leading blank for multiples \u2014 keeps the two code paths consistent.
            if (this.allowEmpty && this.multiple !== "multiple" && (!page || page <= 1) && (!termStr || termStr.trim() === '')) newData.push({ id:'\u00a0', text:'\u00a0' });
            var labelField = this.labelField; if (!labelField) { labelField = "label"; }
            var valueField = this.valueField; if (!valueField) { valueField = "value"; }
            $.each(list, function(idx, curObj) {
                var idVal = curObj[valueField]; if (!idVal) idVal = '\u00a0';
                newData.push({ id:idVal, text:curObj[labelField] })
            });
            return newData;
        },
        serverData: function(params) {
            var hasAllParms = true;
            var dependsOnMap = this.dependsOn; var parmMap = this.optionsParameters;
            var reqData = { moquiSessionToken: this.$root.moquiSessionToken };
            for (var parmName in parmMap) { if (parmMap.hasOwnProperty(parmName)) reqData[parmName] = parmMap[parmName]; }
            for (var doParm in dependsOnMap) { if (dependsOnMap.hasOwnProperty(doParm)) {
                var doValue = $('#' + dependsOnMap[doParm]).val();
                if (!doValue || doValue === "\u00a0") { hasAllParms = false; } else { reqData[doParm] = doValue; }
            }}
            if (params) { reqData.term = params.term || ''; reqData.pageIndex = (params.page || 1) - 1; }
            else if (this.serverSearch) { reqData.term = ''; reqData.pageIndex = 0; }
            reqData.hasAllParms = hasAllParms;
            return reqData;
        },
        processResponse: function(data, params) {
            if (moqui.isArray(data)) {
                return { results:this.processOptionList(data, null, params.term) };
            } else {
                params.page = params.page || 1; // NOTE: 1 based index, is 0 based on server side
                var pageSize = data.pageSize || 20;
                return { results: this.processOptionList(data.options, params.page, params.term),
                    pagination: { more: (data.count ? (params.page * pageSize) < data.count : false) } };
            }
        },
        // SSS #1384: the text an empty drop-down shows while a parent field is blank, or null for 'No results found'. Each
        //    depends-on may carry its own text (depends-empty-texts, keyed by its parameter); a parent without one uses
        //    depends-empty-text (#1366), and with neither it never counts (an optional parent such as a narrowing filter).
        //    The first blank parent that has a text wins. With only depends-empty-text set this is "any parent blank", as before.
        dependsEmptyTextNow: function() {
            var texts = this.dependsEmptyTexts || {}; var general = this.dependsEmptyText; var dependsOnMap = this.dependsOn;
            if (!general && !this.dependsEmptyTexts) return null;
            for (var doParm in dependsOnMap) { if (dependsOnMap.hasOwnProperty(doParm)) {
                var text = texts[doParm] || general; if (!text) continue;
                var doValue = $('#' + dependsOnMap[doParm]).val();
                if (!doValue || doValue === "\u00a0") return text;
            }}
            return null;
        },
        populateFromUrl: function(params) {
            if (!this.optionsUrl || this.optionsUrl.length === 0) return;
            var reqData = this.serverData(params);
            if (!reqData.hasAllParms && !this.dependsOptional) { this.curData = null; return; }
            var vm = this;
            var emptyTextAtRequest = this.dependsEmptyTextNow();
            $.ajax({ type:"POST", url:this.optionsUrl, data:reqData, dataType:"json", headers:{Accept:'application/json'},
                error:moqui.handleAjaxError, success: function(data) {
                    var list = moqui.isArray(data) ? data : data.options;
                    // SSS: a depends-on reload passes the initial value as term for the server; it is not a typed search,
                    //    so it doesn't drop the allow-empty choice
                    // SSS #1366: with depends-empty-text, a parent still blank and nothing to offer shows that text, not a lone blank row
                    if (list && emptyTextAtRequest && list.length === 0) { vm.curData = []; }
                    else if (list) { vm.curData = vm.processOptionList(list, null, (params && !params.dependsReload ? params.term : null)); }
                }});
        }
    },
    mounted: function() {
        var jqEl = $(this.$el);
        var vm = this;
        var opts = { minimumResultsForSearch:10 };
        // SSS #1366: while a depends-on field is blank the open drop-down says why it is empty (depends-empty-text)
        if (this.dependsEmptyText || this.dependsEmptyTexts) {
            opts.language = { noResults: function() { return vm.dependsEmptyTextNow() || 'No results found'; } };
            jqEl.data('sssResetOpts', { language: opts.language }); // the dialog's shown re-init keeps the text
        }
        // SSS #1444: the text of a drop-down with no value. A blank here is an option of its own (id '' or \u00a0), not
        //    select2's "nothing selected", so the placeholder id is one no option has and the blank is drawn as the
        //    placeholder too; the open list still shows the plain blank row, and nothing extra is submitted
        if (this.placeholder && this.multiple !== "multiple") {
            var placeholderText = this.placeholder;
            opts.placeholder = { id:'_placeholder_', text:placeholderText };
            opts.templateSelection = function(data) {
                if (data.id && data.id !== '\u00a0') return data.text;
                return $('<span class="select2-selection__placeholder"></span>').text(placeholderText);
            };
            jqEl.data('sssResetOpts', $.extend({}, jqEl.data('sssResetOpts'), { placeholder:opts.placeholder, templateSelection:opts.templateSelection }));
        }
        if (this.combo) { opts.tags = true; opts.tokenSeparators = [',']; jqEl.addClass("noResetSelect2"); /* so container-dialog's modal-shown handler doesn't clobber tag mode on .select2({}). Space removed from separators so typed values like "Black Dalia" don't get prematurely committed; comma + enter/blur still commit. */ }
        if (this.multiple === "multiple") {
            opts.multiple = true; opts.closeOnSelect = false; opts.width = "100%";
            jqEl.css("min-width", "240px"); // this gets ignored, not sure why select2 isn't passing it through
            jqEl.addClass("noResetSelect2"); // so doesn't get reset on container dialog load
        }
        if (this.options && this.options.length > 0) {
            if (this.allowEmpty && this.multiple !== "multiple") opts.data = [{id:'',text:'\u00a0'}].concat(this.options);
            else opts.data = this.options;
        }
        if (this.serverSearch) {
            if (!this.optionsUrl) console.error("drop-down in form " + this.form + " has no options-url but has server-search=true");
            opts.ajax = { url:this.optionsUrl, type:"POST", dataType:"json", delay:this.serverDelay, cache:true,
                data:this.serverData, processResults:this.processResponse, error:moqui.handleAjaxError };
            opts.minimumInputLength = this.serverMinLength; opts.minimumResultsForSearch = 0;
            // handle width differently because with no options will go to min-width, for table cells/etc use reasonable min-width
            opts.width = "100%";
            jqEl.css("min-width", "200px");
            jqEl.addClass("noResetSelect2"); // so doesn't get reset on container dialog load
        }
        if( this.prioritySearch ) {
            opts.sorter = function(results) {
                var query = $('.select2-search__field').val().toLowerCase();

                // Sorted alpha, but in this precedence order
                var data1 = [] // '^query$'
                var data2 = [] // '^query '
                var data3 = [] // '^query[^ ]+'
                var data4 = [] // '.+query'
                var data5 = [] // Just in case some logic missed something

                var re1 = new RegExp('^' + query + '$');
                var re2 = new RegExp('^' + query + ' ');
                var re3 = new RegExp('^' + query + '[^ ]+');
                var re4 = new RegExp('^.+' + query);

                for( var i = 0; i < results.length; i++ ) {
                         if( results[i].text.toLowerCase().match(re1) ) data1.push(results[i]);
                    else if( results[i].text.toLowerCase().match(re2) ) data2.push(results[i]);
                    else if( results[i].text.toLowerCase().match(re3) ) data3.push(results[i]);
                    else if( results[i].text.toLowerCase().match(re4) ) data4.push(results[i]);
                    else data5.push(results[i])
                }

                data1.sort(function (a, b) { return a.text.toLowerCase().localeCompare(b.text.toLowerCase()); });
                data2.sort(function (a, b) { return a.text.toLowerCase().localeCompare(b.text.toLowerCase()); });
                data3.sort(function (a, b) { return a.text.toLowerCase().localeCompare(b.text.toLowerCase()); });
                data4.sort(function (a, b) { return a.text.toLowerCase().localeCompare(b.text.toLowerCase()); });
                data5.sort(function (a, b) { return a.text.toLowerCase().localeCompare(b.text.toLowerCase()); });

                return data1.concat(data2).concat(data3).concat(data4).concat(data5);
            }
        }
        this.s2Opts = opts;
        jqEl.select2(opts).on('change', function () {
            vm.$emit('input', this.value);
        });
        // sssonline (#1340): submit-on-select submits the drop-down's form when the user picks an option. It listens to
        // select2:select, which only a user's pick fires (the change event also fires while the widget loads its value,
        // which is why upstream left this a TODO); the submit waits a tick so the form reads the new value. The form is
        // the nearest ancestor component with submitForm (m-form), however many components sit in between.
        if (this.submitOnSelect) {
            jqEl.on('select2:select', function () {
                setTimeout(function () {
                    var p = vm.$parent;
                    while (p && typeof p.submitForm !== 'function') p = p.$parent;
                    if (p) p.submitForm();
                }, 0);
            });
        }
        if (this.combo) {
            // Commit typed-but-not-yet-selected text when the dropdown closes (tab, click outside, etc).
            // Select2's selectOnClose only fires when a result is highlighted, which isn't reliable in
            // single-select tag mode — so handle it explicitly here.
            // When the close is caused by an actual selection (click or enter on a result), the search
            // text is still in the field — committing that raw text would overwrite the selection just
            // made (#911). Flag on select2:selecting: it is the cancellable PRE event, guaranteed to fire
            // before the internal select processing that closes the dropdown (the jQuery select2:select
            // event can arrive AFTER select2:closing in this select2 build, so it can't be the flag).
            // Reset on open so a later type-then-click-outside still commits typed text.
            var comboJustSelected = false;
            jqEl.on('select2:open', function() { comboJustSelected = false; });
            jqEl.on('select2:selecting select2:select', function() { comboJustSelected = true; });
            jqEl.on('select2:closing', function() {
                if (comboJustSelected) return;
                var $search = jqEl.parent().find('.select2-search__field');
                var searchVal = $search.val();
                if (searchVal && searchVal.length > 0) {
                    var existing = jqEl.find('option').filter(function() { return this.value === searchVal; });
                    if (existing.length === 0) {
                        jqEl.append(new Option(searchVal, searchVal, true, true));
                    } else {
                        jqEl.val(searchVal);
                    }
                    jqEl.trigger('change');
                }
            });
        }
        if (this.tooltip && this.tooltip.length) jqEl.next().tooltip({ title: function() { return $(this).prev().attr("data-title"); }, placement: "auto", trigger: "hover", container: "body" }).on('click', function(){ $(this).tooltip('hide'); });

        // needed? was a hack for something, but interferes with closeOnSelect:false for multiple: .on('select2:select', function () { jqEl.select2('open').select2('close'); });
        // needed? caused some issues: .on('change', function () { vm.$emit('input', vm.curVal); })
        // SSS: a user who deliberately picks the empty option (or clicks select2's clear x) also forgets lastVal, so an
        //    options reload from a parent field doesn't bring the old pick back; programmatic .val().trigger('change')
        //    fires no select2 user event, and select2's destroy only removes its own '.select2' namespace, so this binds once
        //    (and the starting value isn't put back either: clearedByUser until the user picks a real value again)
        jqEl.on('select2:select.mqLastVal select2:clear.mqLastVal', function(e) {
            var pickedId = e.params && e.params.data ? e.params.data.id : null;
            vm.clearedByUser = (e.type === 'select2:clear' || !pickedId || pickedId === ' ');
            if (vm.clearedByUser) vm.lastVal = null;
        });
        var initValue = this.value;
        if (initValue && initValue.length) { this.curVal = initValue; }
        if (this.optionsUrl && this.optionsUrl.length > 0) {
            var dependsOnMap = this.dependsOn;
            for (var doParm in dependsOnMap) { if (dependsOnMap.hasOwnProperty(doParm)) {
                $('#' + dependsOnMap[doParm]).on('change', function() { vm.populateFromUrl({term:initValue, dependsReload:true}); }); }}
            // do initial populate if not a serverSearch or for serverSearch if we have an initial value do the search so we don't display the ID
            if (this.optionsLoadInit) {
                if (!this.serverSearch) { this.populateFromUrl(); }
                else if (initValue && initValue.length && moqui.isString(initValue)) { this.populateFromUrl({term:initValue}); }
            }
        }
    },
    // #1367: read the value off the select itself. A bare .select2() call here re-made the widget (select2 builds a new
    // instance for every call that passes no method name), tearing down the one on screen each time the value was read
    computed: { curVal: { get: function() { return $(this.$el).val(); },
        set: function(value) { $(this.$el).val(value).trigger('change'); /* console.log('set ' + $(this.$el).attr('name') + ' to ' + this.curVal); */ } } },
    watch: {
        value: function(value) { this.curVal = value; },
        options: function(options) { this.curData = options; },
        curData: function(options) {
            var jqEl = $(this.$el); var vm = this;
            // #1367: a dependent drop-down is re-made here when the field it depends on changes, often just after Tab moved
            // focus onto it. Focus is read from the document as well as select2's own class, and put back on the new
            // widget's own selection box, so the Tab that picked a Grower leaves the user on Block/Ranch, not past it.
            var s2Container = jqEl.next()[0];
            var wasFocused = jqEl.next().hasClass('select2-container--focus') ||
                    (s2Container && document.activeElement && (s2Container === document.activeElement || $.contains(s2Container, document.activeElement))) ||
                    document.activeElement === this.$el;
            // save the lastVal if there is one to remember what was selected even if new options don't have it, just in case options change again
            var saveVal = jqEl.val(); if (!vm.ignoreKey && saveVal && saveVal.length > 1) this.lastVal = saveVal;
            jqEl.select2('destroy'); jqEl.empty();
            this.s2Opts.data = options;
            jqEl.select2(this.s2Opts).on('change', function () { vm.$emit('input', this.value); });
            if (this.tooltip && this.tooltip.length) jqEl.next().tooltip({ title: function() { return $(this).prev().attr("data-title"); }, placement: "auto", trigger: "hover", container: "body" }).on('click', function(){ $(this).tooltip('hide'); });
            if (wasFocused) { var newSelection = jqEl.next().find('.select2-selection'); if (newSelection.length) newSelection.focus(); else jqEl.focus(); }
            setTimeout(function() {
                var setVal = vm.lastVal; if ((!setVal || setVal.length < 2) && !vm.clearedByUser) { setVal = vm.value; }
                if (setVal) {
                    var isInList = false;
                    var setValIsArray = moqui.isArray(setVal);
                    $.each(options, function(idx, curObj) {
                        if (setValIsArray ? setVal.includes(curObj.id) : curObj.id === setVal) isInList = true; });
                    if (isInList) jqEl.val(setVal);
                }
                jqEl.trigger('change');
            }, 50);
        }
    },
    destroyed: function() { $(this.$el).off().select2('destroy'); }
});
Vue.component('text-autocomplete', {
    props: { id:{type:String,required:true}, name:{type:String,required:true}, value:String, valueText:String,
        type:String, size:String, maxlength:String, disabled:Boolean, validationClasses:String, dataVvValidation:String,
        required:Boolean, pattern:String, tooltip:String, form:String, delay:{type:Number,'default':300},
        url:{type:String,required:true}, dependsOn:Object, acParameters:Object, minLength:{type:Number,'default':1},
        showValue:Boolean, useActual:Boolean, skipInitial:Boolean },
    data: function () { return { delayTimeout:null } },
    template:
    '<span><input ref="acinput" :id="acId" :name="acName" :type="type" :value="valueText" :size="size" :maxlength="maxlength" :disabled="disabled"' +
        ' :class="allClasses" :data-vv-validation="validationClasses" :required="required" :pattern="pattern"' +
        ' :data-toggle="tooltipToggle" :title="tooltip" autocomplete="off" :form="form">' +
        '<input ref="hidden" :id="id" type="hidden" :name="name" :value="value" :form="form">' +
        '<span ref="show" v-if="showValue" :id="showId" class="form-autocomplete-value">{{valueText}}</span>' +
    '</span>',
    computed: { acId: function() { return this.id + '_ac'; }, acName: function() { return this.name + '_ac'; },
        allClasses: function() { return 'form-control typeahead' + (this.validationClasses ? ' ' + this.validationClasses : ''); },
        showId: function() { return this.id + '_show'; }, tooltipToggle: function() { return this.tooltip && this.tooltip.length > 0 ? 'tooltip' : null; }
    },
    methods: { fetchResults: function(query, syncResults, asyncResults) {
        if (this.delayTimeout) { clearTimeout(this.delayTimeout); }
        var vm = this;
        this.delayTimeout = setTimeout(function() {
            var dependsOnMap = vm.dependsOn; var parmMap = vm.acParameters;
            var reqData = { term: query, moquiSessionToken: vm.$root.moquiSessionToken };
            for (var parmName in parmMap) { if (parmMap.hasOwnProperty(parmName)) reqData[parmName] = parmMap[parmName]; }
            for (var doParm in dependsOnMap) { if (dependsOnMap.hasOwnProperty(doParm)) {
                var doValue = $('#' + dependsOnMap[doParm]).val(); if (doValue) reqData[doParm] = doValue; }}
            $.ajax({ url: vm.url, type:"POST", dataType:"json", data:reqData, error:moqui.handleAjaxError, success: function(data) {
                var list = moqui.isArray(data) ? data : data.options;
                asyncResults($.map(list, function(item) { return { label:item.label, value:item.value } })); }});
        }, this.delay);
    }},
    mounted: function() {
        var vm = this; var acJqEl = $(this.$refs.acinput); var hidJqEl = $(this.$refs.hidden);
        var showJqEl = this.$refs.show ? $(this.$refs.show) : null;
        acJqEl.typeahead({ minLength:this.minLength, highlight:true, hint:false },
            { limit:99, source: this.fetchResults, display: function(item) { return item.label; }
        });
        acJqEl.bind('typeahead:select', function(event, item) {
            if (item) { this.value = item.value; hidJqEl.val(item.value); hidJqEl.trigger("change"); acJqEl.val(item.label);
                if (showJqEl && item.label) { showJqEl.html(item.label); } return false; }
        });
        acJqEl.change(function() { if (!acJqEl.val()) { hidJqEl.val(""); hidJqEl.trigger("change"); }
                else if (this.useActual) { hidJqEl.val(acJqEl.val()); hidJqEl.trigger("change"); } });
        var dependsOnMap = this.dependsOn;
        for (var doParm in dependsOnMap) { if (dependsOnMap.hasOwnProperty(doParm)) {
            $('#' + dependsOnMap[doParm]).change(function() { hidJqEl.val(""); acJqEl.val(""); }); }}
        if (!this.skipInitial && hidJqEl.val()) {
            var parmMap = this.acParameters;
            var reqData = { term: hidJqEl.val(), moquiSessionToken: this.$root.moquiSessionToken };
            for (var parmName in parmMap) { if (parmMap.hasOwnProperty(parmName)) reqData[parmName] = parmMap[parmName]; }
            for (doParm in dependsOnMap) { if (dependsOnMap.hasOwnProperty(doParm)) {
                var doValue = $('#' + dependsOnMap[doParm]).val(); if (doValue) reqData[doParm] = doValue; }}
            $.ajax({ url:this.url, type:"POST", dataType:"json", data:reqData, error:moqui.handleAjaxError, success: function(data) {
                var list = moqui.isArray(data) ? data : data.options;
                var curValue = hidJqEl.val();
                for (var i = 0; i < list.length; i++) { if (list[i].value == curValue) {
                    acJqEl.val(list[i].label); if (showJqEl) { showJqEl.html(list[i].label); } break; }}
            }});
        }
    }
});

/* ========== webrootVue - root Vue component with router ========== */
Vue.component('subscreens-tabs', {
    data: function() { return { pathIndex:-1 }},
    template:
    '<ul v-if="subscreens.length > 1" class="nav nav-tabs" role="tablist">' +
        '<li v-for="tab in subscreens" :class="{active:tab.active,disabled:tab.disableLink}">' +
            '<span v-if="tab.disabled">{{tab.title}}</span>' +
            '<m-link v-else :href="tab.pathWithParams">{{tab.title}}</m-link>' +
        '</li>' +
    '</ul>',
    computed: { subscreens: function() {
        if (!this.pathIndex || this.pathIndex < 0) return [];
        var navMenu = this.$root.navMenuList[this.pathIndex];
        if (!navMenu || !navMenu.subscreens) return [];
        return navMenu.subscreens;
    }},
    // this approach to get pathIndex won't work if the subscreens-active tag comes before subscreens-tabs
    mounted: function() { this.pathIndex = this.$root.activeSubscreens.length; }
});
Vue.component('subscreens-active', {
    data: function() { return { activeComponent:moqui.EmptyComponent, pathIndex:-1, pathName:null, loadSeq:0 } },
    template: '<component :is="activeComponent"></component>',
    // method instead of a watch on pathName so that it runs even when newPath is the same for non-static reloading
    methods: { loadActive: function() {
        var vm = this;
        var root = vm.$root;
        var pathIndex = vm.pathIndex;
        var curPathList = root.currentPathList;
        var newPath = curPathList[pathIndex];
        var pathChanged = (this.pathName !== newPath);
        this.pathName = newPath;
        if (!newPath || newPath.length === 0) {
            console.info("in subscreens-active newPath is empty, loading EmptyComponent and returning true");
            this.activeComponent = moqui.EmptyComponent;
            return true;
        }
        var fullPath = root.basePath + '/' + curPathList.slice(0, pathIndex + 1).join('/');
        if (!pathChanged && moqui.componentCache.containsKey(fullPath)) {
            // no need to reload component
            // console.info("in subscreens-active returning false because pathChanged is false and componentCache contains " + fullPath);
            return false;
        }
        var urlInfo = { path:fullPath };
        if (pathIndex === (curPathList.length - 1)) {
            var extra = root.extraPathList;
            if (extra && extra.length > 0) { urlInfo.extraPath = extra.join('/'); }
        }
        var search = root.currentSearch;
        if (search && search.length > 0) { urlInfo.search = search; }
        urlInfo.bodyParameters = root.bodyParameters;
        var navMenuItem = root.navMenuList[pathIndex + root.basePathSize];
        if (navMenuItem && navMenuItem.renderModes) urlInfo.renderModes = navMenuItem.renderModes;
        console.info('subscreens-active loadActive pathIndex ' + pathIndex + ' pathName ' + vm.pathName + ' urlInfo ' + JSON.stringify(urlInfo));
        root.loading++;
        // only the latest load for this subscreen may set the component; a superseded response (e.g. the second
        // reloadSubscreens from the menu reply on a same-URL reload) would otherwise mount a second child subscreens-active
        var loadSeq = ++vm.loadSeq;
        root.currentLoadRequest = moqui.loadComponent(urlInfo, function(comp) {
            root.loading--;
            if (loadSeq !== vm.loadSeq) return;
            root.currentLoadRequest = null;
            vm.activeComponent = comp;
        });
        return true;
    }},
    mounted: function() { this.$root.addSubscreen(this); }
});
// Tooltips app-wide: one delegated Bootstrap init instead of per-component/per-form inits. Any element with
// data-toggle="tooltip", or with data-tooltip (for elements whose data-toggle is taken, e.g. dropdown/modal
// triggers), gets the standard tooltip on hover. Per-element title/data-original-title supplies the text.
moqui.tipSweepTimer = null;
// remove any body-attached tooltip whose owner element is gone or hidden; Bootstrap ties them together via
// aria-describedby, and Vue teardown/re-render destroys owners without firing the mouseleave that would hide the tip
moqui.sweepOrphanTips = function() {
    var tipList = document.querySelectorAll('body > div.tooltip');
    for (var ti = 0; ti < tipList.length; ti++) {
        var tipEl = tipList[ti];
        var owner = tipEl.id ? document.querySelector('[aria-describedby="' + tipEl.id + '"]') : null;
        if (!owner || !owner.getClientRects().length) $(tipEl).remove();
    }
    if (moqui.tipSweepTimer !== null && !document.querySelector('body > div.tooltip')) {
        clearInterval(moqui.tipSweepTimer); moqui.tipSweepTimer = null; }
};
$(document.body).tooltip({ selector: '[data-toggle="tooltip"], [data-tooltip]', trigger: 'hover', container: 'body',
    placement: function(tipEl, triggerEl) { return $(triggerEl).closest('.navbar').length ? 'bottom' : 'auto top'; } });
// sweep only while a tooltip is open: self-stopping interval started on show, cleared when none remain
$(document.body).on('shown.bs.tooltip', function() {
    if (moqui.tipSweepTimer === null) moqui.tipSweepTimer = setInterval(moqui.sweepOrphanTips, 500); });
// hide on click (opens dialogs, submits, navigates); read the instance directly so an un-hovered element doesn't get
// a default-options instance created just to hide it
$(document.body).on('click', '[data-toggle="tooltip"], [data-tooltip]', function() {
    var tt = $(this).data('bs.tooltip'); if (tt) tt.hide(); });
// date range (#1113): two date entries under one label (field-row-big range="true", header-field range-thru, or the same
// markup by hand). A start after the end is flagged under the entries and stops the submit; a blank or partly typed side
// and a disabled entry are never flagged. Listens in the capture phase so it runs before every kind of form (m-form,
// form-link, a plain form for a PDF). Returns true when the range is fine.
moqui.checkDateRange = function(rangeEl) {
    var inputs = rangeEl.querySelectorAll('.input-group.date > input');
    var isDate = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/;
    var bad = inputs.length === 2 && !inputs[0].disabled && !inputs[1].disabled &&
            isDate.test(inputs[0].value) && isDate.test(inputs[1].value) && inputs[0].value > inputs[1].value;
    $(rangeEl).toggleClass('aspen-date-range-invalid', bad).find('.aspen-date-range-error').remove();
    if (bad) $('<div class="aspen-date-range-error" role="alert"></div>').text('The start date is after the end date.')
            .appendTo($(rangeEl).find('.aspen-date-range-entries'));
    return !bad;
};
document.addEventListener('submit', function(evt) {
    var ranges = evt.target.querySelectorAll('.aspen-date-range'); var firstBad = null;
    for (var ri = 0; ri < ranges.length; ri++) { if (!moqui.checkDateRange(ranges[ri]) && !firstBad) firstBad = ranges[ri]; }
    if (firstBad) { evt.preventDefault(); evt.stopImmediatePropagation(); $(firstBad).find('input').first().focus(); }
}, true);
// once flagged, look again as either date changes
$(document.body).on('change', '.aspen-date-range-invalid', function() { moqui.checkDateRange(this); });
// More button (#1487): opens and closes the links or fields named by its aria-controls, in place. A field-group with
// more="true" renders one in a form; its fields are submitted whether open or closed.
moqui.moreValues = function(moreEl) {
    return $(moreEl).find(':input[name]').not('[type="hidden"], button').map(function() {
        return { el:this, value:this.type === 'checkbox' || this.type === 'radio' ? this.checked : ($(this).val() || '').toString() }; }).get();
};
moqui.toggleMore = function(btnEl, open) {
    var moreEl = document.getElementById(btnEl.getAttribute('aria-controls')); if (!moreEl) return;
    $(moreEl).toggleClass('in', open);
    $(btnEl).attr('aria-expanded', open ? 'true' : 'false').children('.glyphicon')
            .toggleClass('glyphicon-chevron-up', open).toggleClass('glyphicon-chevron-down', !open);
    if (open && !$(moreEl).data('moreInitial')) {
        // nothing can be entered before the first open, so these are the values the form filled in by itself
        $(moreEl).data('moreInitial', moqui.moreValues(moreEl));
        // a drop-down set up while hidden has no width to measure, so set it up again as the dialogs do
        $(moreEl).find(':not(.noResetSelect2)>select:not(.noResetSelect2)').each(function() { $(this).select2($(this).data('sssResetOpts') || {}); });
    }
};
// after a failed save: open each closed group that holds a field with an error or a value the user entered
moqui.reopenMore = function(formEl, validationErrors) {
    var errorNames = $.map($.makeArray(validationErrors), function(valError) { return valError.field; });
    $(formEl).find('.aspen-btn-more[aria-expanded="false"]').each(function() {
        var moreEl = document.getElementById(this.getAttribute('aria-controls')); if (!moreEl) return;
        var hasError = $(moreEl).find('.has-error').length > 0 || $(moreEl).find(':input[name]').filter(function() {
            return errorNames.indexOf(this.name) >= 0; }).length > 0;
        var entered = ($(moreEl).data('moreInitial') || []).some(function(initial) {
            if (typeof initial.value === 'boolean') return initial.el.checked !== initial.value;
            var value = ($(initial.el).val() || '').toString();
            return value.length > 0 && value !== initial.value;
        });
        if (hasError || entered) moqui.toggleMore(this, true);
    });
};
$(document.body).on('click', '.aspen-btn-more', function() { moqui.toggleMore(this, this.getAttribute('aria-expanded') !== 'true'); });
// companion download (card #1165): a check PDF button or link carrying a non-blank alsoDownloadUrl (set when some checks
// need a separate attachment sheet) also downloads that URL on the same click; a hidden iframe fetches it so the page
// itself is not navigated. Buttons carry it as a form input, plain links (transitions without actions) in their href.
// The browser may ask once to allow multiple downloads.
moqui.alsoDownload = function(url) {
    url = url ? url.trim() : ''; if (!url.length) return;
    var frame = document.createElement('iframe');
    frame.style.display = 'none'; frame.src = url;
    document.body.appendChild(frame);
    setTimeout(function() { if (frame.parentNode) frame.parentNode.removeChild(frame); }, 120000);
};
$(document.body).on('click', 'button[type="submit"], input[type="submit"]', function() {
    var form = this.form; if (!form) return;
    var input = form.querySelector('input[name="alsoDownloadUrl"]');
    if (input) moqui.alsoDownload(input.value);
});
$(document.body).on('click', 'a[href*="alsoDownloadUrl="]', function() {
    try { moqui.alsoDownload(new URL(this.href, window.location.href).searchParams.get('alsoDownloadUrl')); }
    catch (e) { console.warn('alsoDownloadUrl not readable from link: ' + e); }
});
moqui.webrootVue = new Vue({
    el: '#apps-root',
    data: { basePath:"", linkBasePath:"", currentPathList:[], extraPathList:[], activeSubscreens:[], currentParameters:{}, bodyParameters:null,
        navMenuList:[], navHistoryList:[], navPlugins:[], notifyHistoryList:[],
        lastNavTime:Date.now(), loading:0, currentLoadRequest:null, activeContainers:{}, urlListeners:[],
        moquiSessionToken:"", appHost:"", appRootPath:"", userId:"", locale:"en", notificationClient:null, qzVue:null },
    methods: {
        setUrl: function(url, bodyParameters, skipHistoryPush) {
            // make sure any open modals are closed before setting current URL
            $('.modal.in').modal('hide');
            // remove any orphaned Bootstrap tooltips left in the body when their trigger element was
            // destroyed by Vue without firing a mouseleave (SPA teardown leaves container:'body' tips behind)
            $('body > div.tooltip').remove();
            // cancel current load if needed
            if (this.currentLoadRequest) {
                console.log("Aborting current page load currentLinkUrl " + this.currentLinkUrl + " url " + url);
                this.currentLoadRequest.abort();
                this.currentLoadRequest = null;
                this.loading = 0;
            }
            // always set bodyParameters, setting to null when not specified to clear out previous
            this.bodyParameters = bodyParameters;
            url = this.getLinkPath(url);
            // console.info('setting url ' + url + ', cur ' + this.currentLinkUrl);
            if (this.currentLinkUrl === url && url !== this.linkBasePath) {
                this.reloadMenuData();
                this.reloadSubscreens(); /* console.info('reloading, same url ' + url); */
            } else {
                var href = url;
                var ssIdx = href.indexOf('://');
                if (ssIdx >= 0) {
                    var slIdx = href.indexOf('/', ssIdx + 3);
                    if (slIdx === -1) return;
                    href = href.slice(slIdx);
                }
                var splitHref = href.split("?");
                // clear out extra path, to be set from nav menu data if needed
                this.extraPathList = [];
                // set currentSearch before currentPath so that it is available when path updates
                if (splitHref.length > 1 && splitHref[1].length > 0) { this.currentSearch = splitHref[1]; } else { this.currentSearch = ""; }
                this.currentPath = splitHref[0];
                // with url cleaned up through setters now get current screen url for menu
                var srch = this.currentSearch;
                var screenUrl = this.currentPath + (srch.length > 0 ? '?' + srch : '');
                if (!screenUrl || screenUrl.length === 0) return;
                console.info("current URL changing to " + screenUrl);
                this.lastNavTime = Date.now();
                // TODO: somehow only clear out activeContainers that are in subscreens actually reloaded? may cause issues if any but last screen have dynamic-container
                this.activeContainers = {};

                // update menu, which triggers update of screen/subscreen components
                var vm = this;
                var menuDataUrl = this.appRootPath && this.appRootPath.length && screenUrl.indexOf(this.appRootPath) === 0 ?
                    this.appRootPath + "/menuData" + screenUrl.slice(this.appRootPath.length) : "/menuData" + screenUrl;
                $.ajax({ type:"GET", url:menuDataUrl, dataType:"text", error: function(jqXHR, textStatus, errorThrown) {
                    moqui.handleAjaxError(jqXHR, textStatus, errorThrown);
                    // an address with no screen fails here, before any page load; with no page showing yet the spinner would
                    // turn forever. A page already open stays as it is, with the notice.
                    var top = vm.activeSubscreens[0];
                    if (jqXHR.status === 404 && vm.currentLinkUrl === url && top && top.activeComponent === moqui.EmptyComponent)
                        top.activeComponent = moqui.loadNotFound(jqXHR);
                }, success: function(outerListText) {
                    var outerList = null;
                    // console.log("menu response " + outerListText);
                    try { outerList = JSON.parse(outerListText); } catch (e) { console.info("Error parson menu list JSON: " + e); }
                    if (outerList && moqui.isArray(outerList)) {
                        vm.navMenuList = outerList;
                        /* console.info('navMenuList ' + JSON.stringify(outerList)); */
                    }
                }});

                // set the window URL; when this call is a result of the browser's own back/forward
                // navigation (popstate) or the initial page load, the history entry already exists
                // so use replaceState to avoid pushing a duplicate entry that corrupts the back/forward stack
                if (skipHistoryPush) {
                    window.history.replaceState(null, this.ScreenTitle, url);
                } else {
                    window.history.pushState(null, this.ScreenTitle, url);
                }
                // notify url listeners
                this.urlListeners.forEach(function(callback) { callback(url, this) }, this);
                // scroll to top
                document.documentElement.scrollTop = 0;
                document.body.scrollTop = 0;
            }
        },
        setParameters: function(parmObj) {
            if (parmObj) {
                this.$root.currentParameters = $.extend({}, this.$root.currentParameters, parmObj);
                // no path change so just need to update parameters on most recent history item
                var curUrl = this.currentLinkUrl;
                var curHistoryItem = this.navHistoryList[0];
                curHistoryItem.pathWithParams = curUrl;
                window.history.pushState(null, curHistoryItem.title || '', curUrl);
            }
            this.$root.reloadSubscreens();
        },
        addSubscreen: function(saComp) {
            var pathIdx = this.activeSubscreens.length;
            // console.info('addSubscreen idx ' + pathIdx + ' pathName ' + this.currentPathList[pathIdx]);
            saComp.pathIndex = pathIdx;
            // setting pathName here handles initial load of subscreens-active; this may be undefined if we have more activeSubscreens than currentPathList items
            saComp.loadActive();
            this.activeSubscreens.push(saComp);
        },
        reloadMenuData: function() {
            // re-fetch nav menu for the current screen; needed on same-URL reloads (e.g. after a form save)
            // because tab visibility can depend on screen state (required-parameter subscreens, pre-actions)
            var srch = this.currentSearch;
            var screenUrl = this.currentPath + (srch.length > 0 ? '?' + srch : '');
            if (!screenUrl || screenUrl.length === 0) return;
            var vm = this;
            var menuDataUrl = this.appRootPath && this.appRootPath.length && screenUrl.indexOf(this.appRootPath) === 0 ?
                this.appRootPath + "/menuData" + screenUrl.slice(this.appRootPath.length) : "/menuData" + screenUrl;
            $.ajax({ type:"GET", url:menuDataUrl, dataType:"text", error:moqui.handleAjaxError, success: function(outerListText) {
                var outerList = null;
                try { outerList = JSON.parse(outerListText); } catch (e) { console.info("Error parsing menu list JSON: " + e); }
                if (outerList && moqui.isArray(outerList)) { vm.navMenuList = outerList; }
            }});
        },
        reloadSubscreens: function() {
            // console.info('reloadSubscreens path ' + JSON.stringify(this.currentPathList) + ' currentParameters ' + JSON.stringify(this.currentParameters) + ' currentSearch ' + this.currentSearch);
            var fullPathList = this.currentPathList;
            var activeSubscreens = this.activeSubscreens;
            console.info("reloadSubscreens currentPathList " + JSON.stringify(this.currentPathList));
            if (fullPathList.length === 0 && activeSubscreens.length > 0) {
                activeSubscreens.splice(1);
                activeSubscreens[0].loadActive();
                return;
            }
            for (var i=0; i<activeSubscreens.length; i++) {
                if (i >= fullPathList.length) break;
                // always try loading the active subscreen and see if actually loaded
                var loaded = activeSubscreens[i].loadActive();
                // clear out remaining activeSubscreens, after first changed loads its placeholders will register and load
                if (loaded) activeSubscreens.splice(i+1);
            }
        },
        goPreviousScreen: function() {
            var currentPath = this.currentPath;
            var navHistoryList = this.navHistoryList;
            var prevHist;
            for (var hi = 0; hi < navHistoryList.length; hi++) {
                if (navHistoryList[hi].pathWithParams.indexOf(currentPath) < 0) { prevHist = navHistoryList[hi]; break; } }
            if (prevHist && prevHist.pathWithParams && prevHist.pathWithParams.length) this.setUrl(prevHist.pathWithParams)
        },
        // all container components added with this must have reload() and load(url) methods
        addContainer: function(contId, comp) { this.activeContainers[contId] = comp; },
        reloadContainer: function(contId) { var contComp = this.activeContainers[contId];
            if (contComp) { contComp.reload(); } else { console.error("Container with ID " + contId + " not found, not reloading"); }},
        loadContainer: function(contId, url) { var contComp = this.activeContainers[contId];
            if (contComp) { contComp.load(url); } else { console.error("Container with ID " + contId + " not found, not loading url " + url); }},
        addNavPlugin: function(url) { var vm = this; moqui.loadComponent(this.appRootPath + url, function(comp) { if (!comp.isNotFound) vm.navPlugins.push(comp); }) },
        addNavPluginsWait: function(urlList, urlIndex) { if (urlList && urlList.length > urlIndex) {
            this.addNavPlugin(urlList[urlIndex]);
            var vm = this;
            if (urlList.length > (urlIndex + 1)) { setTimeout(function(){ vm.addNavPluginsWait(urlList, urlIndex + 1); }, 500); }
        } },
        addUrlListener: function(urlListenerFunction) {
            if (this.urlListeners.indexOf(urlListenerFunction) >= 0) return;
            this.urlListeners.push(urlListenerFunction);
        },
        addNotify: function(message, type) {
            var histList = this.notifyHistoryList.slice(0);
            var nowDate = new Date();
            var nh = nowDate.getHours(); if (nh < 10) nh = '0' + nh;
            var nm = nowDate.getMinutes(); if (nm < 10) nm = '0' + nm;
            // var ns = nowDate.getSeconds(); if (ns < 10) ns = '0' + ns;
            histList.unshift({message:message, type:type, time:(nh + ':' + nm)}); //  + ':' + ns
            while (histList.length > 25) { histList.pop(); }
            this.notifyHistoryList = histList;
        },
        switchDarkLight: function() {
            var jqBody = $("body"); jqBody.toggleClass("bg-dark"); jqBody.toggleClass("bg-light");
            var currentStyle = jqBody.hasClass("bg-dark") ? "bg-dark" : "bg-light";
            $.ajax({ type:'POST', url:(this.appRootPath + '/apps/setPreference'), error:moqui.handleAjaxError,
                data:{ moquiSessionToken:this.moquiSessionToken, preferenceKey:'OUTER_STYLE', preferenceValue:currentStyle } });
        },
        showScreenDocDialog: function(docIndex) {
            $("#screen-document-dialog").modal("show");
            $("#screen-document-dialog-body").load(this.currentPath + '/screenDoc?docIndex=' + docIndex);
        },
        stopProp: function (e) { e.stopPropagation(); },
        sanitizeNotifyHtml: function(raw) {
            if (raw == null) return '';
            raw = String(raw);

            var esc = raw
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');

            // allow a small whitelist of tags (no attributes)
            esc = esc.replace(/&lt;(\/?(?:b|strong|i|em|br|p|ul|ol|li|small|code|pre))&gt;/gi, '<$1>');
            esc = esc.replace(/<([a-z0-9]+)\s+[^>]*>/gi, '<$1>');

            return esc;
        },
        getNavHref: function(navIndex) {
            // explicit null/undefined check: index 0 (the Applications root) is a valid index, a falsy
            // check resolved it to the current screen and re-rendered it, wiping unsubmitted form input
            if (navIndex == null) navIndex = this.navMenuList.length - 1;
            var navMenu = this.navMenuList[navIndex];
            if (navMenu.extraPathList && navMenu.extraPathList.length) {
                var href = navMenu.path + '/' + navMenu.extraPathList.join('/');
                var questionIdx = navMenu.pathWithParams.indexOf("?");
                if (questionIdx > 0) { href += navMenu.pathWithParams.slice(questionIdx); }
                return href;
            } else {
                return navMenu.pathWithParams || navMenu.path;
            }
        },
        getLinkPath: function(path) {
            if (this.appRootPath && this.appRootPath.length && path.indexOf(this.appRootPath) !== 0) path = this.appRootPath + path;
            var pathList = path.split('/');
            // element 0 in array after split is empty string from leading '/'
            var wrapperIdx = this.appRootPath.split('/').length;
            pathList[wrapperIdx] = this.linkBasePath.split('/').slice(-1);
            path = pathList.join("/");
            return path;
        }
    },
    watch: {
        navMenuList: function(newList) { if (newList.length > 0) {
            var cur = newList[newList.length - 1];
            var par = newList.length > 1 ? newList[newList.length - 2] : null;
            // if there is an extraPathList set it now
            if (cur.extraPathList) this.extraPathList = cur.extraPathList;
            // make sure full currentPathList and activeSubscreens is populated (necessary for minimal path urls)
            // fullPathList is the path after the base path, menu and link paths are in the screen tree context only so need to subtract off the appRootPath (Servlet Context Path)
            var basePathSize = this.basePathSize;
            var fullPathList = cur.path.split('/').slice(basePathSize + 1);
            console.info('nav updated fullPath ' + JSON.stringify(fullPathList) + ' currentPathList ' + JSON.stringify(this.currentPathList) + ' cur.path ' + cur.path + ' basePathSize ' + basePathSize);
            this.currentPathList = fullPathList;
            this.reloadSubscreens();

            // update history and document.title
            var newTitle = (par ? par.title + ' - ' : '') + cur.title;
            var curUrl = cur.pathWithParams;
            var questIdx = curUrl.indexOf("?");
            if (questIdx > 0) {
                var excludeKeys = ["pageIndex", "orderBySelect", "orderByField", "moquiSessionToken"];
                var parmList = curUrl.substring(questIdx+1).split("&");
                curUrl = curUrl.substring(0, questIdx);
                var dpCount = 0;
                var titleParms = "";
                for (var pi=0; pi<parmList.length; pi++) {
                    var parm = parmList[pi];
                    if (curUrl.indexOf("?") === -1) { curUrl += "?"; } else { curUrl += "&"; }
                    curUrl += parm;
                    // from here down only add to title parms
                    if (dpCount > 3) continue; // add up to 4 parms to the title
                    var eqIdx = parm.indexOf("=");
                    if (eqIdx > 0) {
                        var key = parm.substring(0, eqIdx);
                        var value = parm.substring(eqIdx + 1);
                        if (key.indexOf("_op") > 0 || key.indexOf("_not") > 0 || key.indexOf("_ic") > 0 || excludeKeys.indexOf(key) >= 0 || key === value) continue;
                        if (titleParms.length > 0) titleParms += ", ";
                        titleParms += decodeURIComponent(value);
                        dpCount++;
                    }
                }
                if (titleParms.length > 0) {
                    if (titleParms.length > 70) titleParms = titleParms.substring(0, 70) + "...";
                    newTitle = newTitle + " (" + titleParms + ")";
                }
            }
            var navHistoryList = this.navHistoryList;
            for (var hi=0; hi<navHistoryList.length;) {
                if (navHistoryList[hi].pathWithParams === curUrl) { navHistoryList.splice(hi,1); } else { hi++; } }
            navHistoryList.unshift({ title:newTitle, pathWithParams:curUrl, image:cur.image, imageType:cur.imageType });
            while (navHistoryList.length > 25) { navHistoryList.pop(); }
            document.title = newTitle;
        }},
        currentPathList: function(newList) {
            // console.info('set currentPathList to ' + JSON.stringify(newList) + ' activeSubscreens.length ' + this.activeSubscreens.length);
            var lastPath = newList[newList.length - 1];
            if (lastPath) { $(this.$el).removeClass().addClass(lastPath); }
        }
    },
    computed: {
        currentPath: {
            get: function() { var curPath = this.currentPathList; var extraPath = this.extraPathList;
                return this.basePath + (curPath && curPath.length > 0 ? '/' + curPath.join('/') : '') +
                    (extraPath && extraPath.length > 0 ? '/' + extraPath.join('/') : ''); },
            set: function(newPath) {
                if (!newPath || newPath.length === 0) { this.currentPathList = []; return; }
                if (newPath.slice(newPath.length - 1) === '/') newPath = newPath.slice(0, newPath.length - 1);
                if (newPath.indexOf(this.linkBasePath) === 0) { newPath = newPath.slice(this.linkBasePath.length + 1); }
                else if (newPath.indexOf(this.basePath) === 0) { newPath = newPath.slice(this.basePath.length + 1); }
                this.currentPathList = newPath.split('/');
            }
        },
        currentLinkPath: function() {
            var curPath = this.currentPathList; var extraPath = this.extraPathList;
            return this.linkBasePath + (curPath && curPath.length > 0 ? '/' + curPath.join('/') : '') +
                (extraPath && extraPath.length > 0 ? '/' + extraPath.join('/') : '');
        },
        currentSearch: {
            get: function() { return moqui.objToSearch(this.currentParameters); },
            set: function(newSearch) { this.currentParameters = moqui.searchToObj(newSearch); }
        },
        currentLinkUrl: function() { var search = this.currentSearch; return this.currentLinkPath + (search.length > 0 ? '?' + search : ''); },
        basePathSize: function() { return this.basePath.split('/').length - this.appRootPath.split('/').length; },
        ScreenTitle: function() { return this.navMenuList.length > 0 ? this.navMenuList[this.navMenuList.length - 1].title : ""; },
        documentMenuList: function() {
            var docList = [];
            for (var i = 0; i < this.navMenuList.length; i++) {
                var screenDocList = this.navMenuList[i].screenDocList;
                if (screenDocList && screenDocList.length) { screenDocList.forEach(function(el) { docList.push(el);}); }
            }
            return docList;
        }
    },
    created: function() {
        this.moquiSessionToken = $("#confMoquiSessionToken").val();
        this.appHost = $("#confAppHost").val(); this.appRootPath = $("#confAppRootPath").val();
        this.basePath = $("#confBasePath").val(); this.linkBasePath = $("#confLinkBasePath").val();
        this.userId = $("#confUserId").val();
        this.locale = $("#confLocale").val(); if (moqui.localeMap[this.locale]) this.locale = moqui.localeMap[this.locale];

        var confOuterStyle = $("#confOuterStyle").val();
        if (confOuterStyle) {
            var jqBody = $("body");
            var currentStyle = jqBody.hasClass("bg-dark") ? "bg-dark" : "bg-light";
            if (currentStyle !== confOuterStyle) { jqBody.removeClass(currentStyle); jqBody.addClass(confOuterStyle); }
        }

        this.notificationClient = new moqui.NotificationClient((location.protocol === 'https:' ? 'wss://' : 'ws://') + this.appHost + this.appRootPath + "/notws");

        var navPluginUrlList = [];
        $('.confNavPluginUrl').each(function(idx, el) { navPluginUrlList.push($(el).val()); });
        this.addNavPluginsWait(navPluginUrlList, 0);
    },
    mounted: function() {
        var jqEl = $(this.$el);
        // navbar tooltips come from the app-wide delegated init (data-toggle="tooltip" or data-tooltip markers)
        // load the current screen; skip pushing a new history entry since we're just syncing to the URL already loaded
        this.setUrl(window.location.pathname + window.location.search, null, true);
        // init the NotificationClient and register 'displayNotify' as the default listener
        this.notificationClient.registerListener("ALL");

        $("#screen-document-dialog").on("hidden.bs.modal", function () { var jqEl = $("#screen-document-dialog-body");
                jqEl.empty(); jqEl.append('<div class="spinner"><div></div></div>'); });

        // Disable browser notifications because they're dumb
        // request Notification permission on load if not already granted or denied
/*
        if (window.Notification && Notification.permission !== "granted" && Notification.permission !== "denied") {
            Notification.requestPermission(function (status) {
                if (status === "granted") {
                    moqui.notifyMessages("Browser notifications enabled, if you don't want them use browser notification settings to block");
                } else if (status === "denied") {
                    moqui.notifyMessages("Browser notifications disabled, if you want them use browser notification settings to allow");
                }
            });
        }
*/
    }

});
window.addEventListener('popstate', function() { moqui.webrootVue.setUrl(window.location.pathname + window.location.search, null, true); });

/* ========== sssonline (Simple Report #1153): in-app confirmations for the saved-find Schedule and Stop Schedule buttons ==========
   The Find Options template renders a visible type="button" that calls one of these and a hidden submit button
   (button.aspen-confirm-submit, named ScheduleFind or StopSchedule); confirming clicks the hidden one so the m-form posts
   it. Never a native browser dialog. The dialog stacks above the Find Options dialog. */
moqui.aspenConfirmDialog = function(title, text, confirmText, danger, onConfirm) {
    function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; }
    var modal = el('div', 'modal fade'); modal.setAttribute('tabindex', '-1'); modal.style.zIndex = '1070';
    var dialog = el('div', 'modal-dialog'); dialog.style.width = '560px';
    var content = el('div', 'modal-content');
    var header = el('div', 'modal-header');
    var close = el('button', 'close', '×'); close.type = 'button'; close.setAttribute('data-dismiss', 'modal');
    header.appendChild(close); header.appendChild(el('h4', 'modal-title', title));
    var body = el('div', 'modal-body'); body.appendChild(el('p', null, text));
    var footer = el('div', 'modal-footer');
    var cancel = el('button', 'btn btn-primary', 'Cancel'); cancel.type = 'button'; cancel.setAttribute('data-dismiss', 'modal');
    var ok = el('button', 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), confirmText); ok.type = 'button';
    ok.addEventListener('click', function() { $(modal).modal('hide'); if (onConfirm) onConfirm(); });
    footer.appendChild(cancel); footer.appendChild(ok);
    content.appendChild(header); content.appendChild(body); content.appendChild(footer);
    dialog.appendChild(content); modal.appendChild(dialog); document.body.appendChild(modal);
    $(modal).on('shown.bs.modal', function() { $('.modal-backdrop').last().css('z-index', 1065); });
    $(modal).on('hidden.bs.modal', function() { $(modal).remove(); if ($('.modal.in').length) $('body').addClass('modal-open'); });
    $(modal).modal('show');
};
moqui.aspenConfirmSubmit = function(btn) {
    var $b = $(btn);
    moqui.aspenConfirmDialog($b.attr('data-confirm-title'), $b.attr('data-confirm-text'), $b.attr('data-confirm-button'),
        $b.attr('data-confirm-danger') === 'true', function() { $b.closest('form').find('button.aspen-confirm-submit').trigger('click'); });
};
moqui.aspenConfirmSchedule = function(btn) {
    var $b = $(btn), $form = $b.closest('form');
    var mode = $form.find('[name="renderMode"]').val() || 'xlsx';
    var cron = $form.find('[name="cronSelected"]').val() || '0 0 6 ? * MON-FRI';
    var schedules = { '0 0 6 ? * MON-FRI':['Monday-Friday', 'data-first-0-0-6-mon-fri'], '0 0 6 ? * *':['Every Day', 'data-first-0-0-6-every-day'],
        '0 0 6 ? * MON':['Monday Only', 'data-first-0-0-6-mon'], '0 0 6 1 * ?':['Monthly', 'data-first-0-0-6-1'] };
    var info = schedules[cron] || [cron, null];
    var first = info[1] ? $b.attr(info[1]) : '';
    var text = "Email '" + $b.attr('data-find-name') + "' to " + $b.attr('data-email') + ' ' + info[0] + ' at 6:00 AM as ' +
        (mode === 'xsl-fo' ? 'PDF' : mode.toUpperCase()) + '?' + (first ? ' The first email arrives ' + first + '.' : '');
    moqui.aspenConfirmDialog('Schedule Email?', text, 'Schedule', false, function() { $form.find('button.aspen-confirm-submit').trigger('click'); });
};

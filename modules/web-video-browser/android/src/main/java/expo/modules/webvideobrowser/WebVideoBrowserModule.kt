package expo.modules.webvideobrowser

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WebVideoBrowserModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WebVideoBrowser")

    View(WebVideoBrowserView::class) {
      Events("onVideoFound", "onPageState")

      Prop("url") { view: WebVideoBrowserView, url: String ->
        view.load(url)
      }

      Prop("desktop") { view: WebVideoBrowserView, desktop: Boolean ->
        view.setDesktop(desktop)
      }

      AsyncFunction("goBack") { view: WebVideoBrowserView ->
        view.goBack()
      }

      AsyncFunction("reload") { view: WebVideoBrowserView ->
        view.reload()
      }

      OnViewDestroys { view: WebVideoBrowserView ->
        view.release()
      }
    }
  }
}
